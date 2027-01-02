package dev.zylo.eye

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.os.Handler
import android.os.Looper
import kotlin.math.abs
import kotlin.math.asin
import kotlin.math.atan2
import kotlin.math.sqrt

/**
 * Gimbal-lock-free, low-pass damped native tilt stream (`TYPE_GAME_ROTATION_VECTOR`
 * with accelerometer fallback).
 *
 * Uses relative rotation matrix deltas against an anchored initial attitude `R0` so
 * tilting the handset at ANY posture (flat, 45 deg handheld, upright 90 deg, supine)
 * smoothly drives normalized `(gx, gy)` in `[-1, 1]` at <= 30 Hz without Euler flips.
 * Registers on the main Looper so OEM ROMs never silently drop callbacks invoked off
 * a Rust/Tokio IPC worker thread.
 */
class ZyloMotionSensor(
    context: Context,
    private val onTilt: (gx: Float, gy: Float, sensor: String, tsMs: Long) -> Unit,
) : SensorEventListener {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val manager: SensorManager? = try {
        context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
    } catch (_: Throwable) {
        null
    }
    private val rotSensor: Sensor? = try {
        manager?.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR)
            ?: manager?.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)
    } catch (_: Throwable) {
        null
    }
    private val accelSensor: Sensor? = try {
        manager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
    } catch (_: Throwable) {
        null
    }

    @Volatile private var enabledByUi = false
    @Volatile private var hostResumed = false
    @Volatile private var registered = false

    private val currentMatrix = FloatArray(9)
    private val initialMatrix = FloatArray(9)
    private var hasInitial = false

    private var filteredX = 0f
    private var filteredY = 0f
    private var accelBaseX = 0f
    private var accelBaseY = 0f
    private var lastEmitMs = 0L

    // Responsive yet velvet-damped low-pass smoothing at ~30 Hz
    private val alpha = 0.22f
    private val minIntervalMs = 33L
    // Full deflection achieved at ~24 deg relative wrist tilt (1 / sin(24 deg) ~= 2.46)
    private val tiltGain = 2.46f
    // Subtle baseline adaptation only when user holds a steady new posture past ~12% deflection
    private val recenterRate = 0.0028f

    fun setEnabled(enabled: Boolean) {
        enabledByUi = enabled
        if (enabled) {
            hasInitial = false
        }
        syncRegistration()
    }

    fun recenter() {
        mainHandler.post {
            hasInitial = false
            filteredX = 0f
            filteredY = 0f
        }
    }

    fun onHostResume() {
        hostResumed = true
        hasInitial = false
        syncRegistration()
    }

    fun onHostPause() {
        hostResumed = false
        syncRegistration()
    }

    fun stop() {
        enabledByUi = false
        hostResumed = false
        syncRegistration()
    }

    private fun syncRegistration() {
        mainHandler.post {
            try {
                val shouldRun = enabledByUi && hostResumed
                if (shouldRun && !registered) {
                    val sensor = rotSensor ?: accelSensor ?: return@post
                    hasInitial = false
                    val ok = manager?.registerListener(
                        this,
                        sensor,
                        SensorManager.SENSOR_DELAY_GAME,
                        mainHandler,
                    ) ?: false
                    registered = ok
                } else if (!shouldRun && registered) {
                    manager?.unregisterListener(this)
                    registered = false
                    hasInitial = false
                    filteredX = 0f
                    filteredY = 0f
                }
            } catch (_: Throwable) {
                registered = false
            }
        }
    }

    override fun onSensorChanged(event: SensorEvent?) {
        event ?: return
        try {
            val now = System.currentTimeMillis()
            if (now - lastEmitMs < minIntervalMs) return

            val rawX: Float
            val rawY: Float
            val sensorName: String

            if (event.sensor.type == Sensor.TYPE_GAME_ROTATION_VECTOR ||
                event.sensor.type == Sensor.TYPE_ROTATION_VECTOR
            ) {
                SensorManager.getRotationMatrixFromVector(currentMatrix, event.values)
                if (!hasInitial) {
                    System.arraycopy(currentMatrix, 0, initialMatrix, 0, 9)
                    hasInitial = true
                    filteredX = 0f
                    filteredY = 0f
                    lastEmitMs = now
                    onTilt(0f, 0f, "game_rotation_vector", now)
                    return
                }
                // Gimbal-lock-free relative rotation matrix deltas (R0^T * R_cur):
                // Column 2 of R0 = initial screen normal Z0 in world coordinates.
                // Column 0 of R_cur = current screen right X_cur in world coordinates.
                // Column 1 of R_cur = current screen up Y_cur in world coordinates.
                val deltaX = -(initialMatrix[2] * currentMatrix[0] +
                    initialMatrix[5] * currentMatrix[3] +
                    initialMatrix[8] * currentMatrix[6])
                val deltaY = (initialMatrix[2] * currentMatrix[1] +
                    initialMatrix[5] * currentMatrix[4] +
                    initialMatrix[8] * currentMatrix[7])

                rawX = (deltaX * tiltGain).coerceIn(-1f, 1f)
                rawY = (deltaY * tiltGain).coerceIn(-1f, 1f)

                // Slow organic drift toward sustained new posture (prevents pegging while lying down)
                if (abs(deltaX) > 0.08f || abs(deltaY) > 0.08f) {
                    for (i in 0..8) {
                        initialMatrix[i] += recenterRate * (currentMatrix[i] - initialMatrix[i])
                    }
                    orthonormalize3x3(initialMatrix)
                }
                sensorName = "game_rotation_vector"
            } else {
                val ax = event.values[0]
                val ay = event.values[1]
                val az = event.values[2]
                val norm = sqrt((ax * ax + ay * ay + az * az).toDouble()).toFloat().coerceAtLeast(0.01f)
                val roll = (atan2(-ax.toDouble(), az.toDouble()) / Math.toRadians(26.0)).toFloat()
                val pitch = (asin((ay / norm).coerceIn(-1f, 1f).toDouble()) / Math.toRadians(26.0)).toFloat()
                if (!hasInitial) {
                    accelBaseX = roll
                    accelBaseY = pitch
                    hasInitial = true
                } else {
                    accelBaseX += recenterRate * (roll - accelBaseX)
                    accelBaseY += recenterRate * (pitch - accelBaseY)
                }
                rawX = (roll - accelBaseX).coerceIn(-1f, 1f)
                rawY = (pitch - accelBaseY).coerceIn(-1f, 1f)
                sensorName = "accelerometer"
            }

            filteredX += alpha * (rawX - filteredX)
            filteredY += alpha * (rawY - filteredY)
            lastEmitMs = now
            onTilt(filteredX.coerceIn(-1f, 1f), filteredY.coerceIn(-1f, 1f), sensorName, now)
        } catch (_: Throwable) {
            // Swallow malformed OEM sensor events without impacting UI thread.
        }
    }

    /** Re-orthonormalizes the 3x3 row-major matrix columns after gentle baseline drift. */
    private fun orthonormalize3x3(m: FloatArray) {
        // Column 0 (X)
        val xLen = sqrt((m[0] * m[0] + m[3] * m[3] + m[6] * m[6]).toDouble()).toFloat().coerceAtLeast(1e-5f)
        m[0] /= xLen; m[3] /= xLen; m[6] /= xLen
        // Column 1 (Y) orthogonalized against X
        val dotXY = m[0] * m[1] + m[3] * m[4] + m[6] * m[7]
        m[1] -= dotXY * m[0]; m[4] -= dotXY * m[3]; m[7] -= dotXY * m[6]
        val yLen = sqrt((m[1] * m[1] + m[4] * m[4] + m[7] * m[7]).toDouble()).toFloat().coerceAtLeast(1e-5f)
        m[1] /= yLen; m[4] /= yLen; m[7] /= yLen
        // Column 2 (Z = X x Y)
        m[2] = m[3] * m[7] - m[6] * m[4]
        m[5] = m[6] * m[1] - m[0] * m[7]
        m[8] = m[0] * m[4] - m[3] * m[1]
    }

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {
        // No-op.
    }
}
