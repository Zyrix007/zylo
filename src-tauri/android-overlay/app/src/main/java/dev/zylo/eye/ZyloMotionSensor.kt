package dev.zylo.eye

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import kotlin.math.asin
import kotlin.math.atan2

/**
 * Low-pass damped native tilt stream (`TYPE_GAME_ROTATION_VECTOR` with accelerometer fallback).
 * Emits normalized `(gx, gy)` in `[-1, 1]` at <= 30 Hz strictly while enabled AND resumed.
 */
class ZyloMotionSensor(
    context: Context,
    private val onTilt: (gx: Float, gy: Float, sensor: String, tsMs: Long) -> Unit,
) : SensorEventListener {
    private val manager: SensorManager? = try {
        context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
    } catch (_: Throwable) {
        null
    }
    private val rotSensor: Sensor? = try {
        manager?.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR)
    } catch (_: Throwable) {
        null
    }
    private val accelSensor: Sensor? = try {
        manager?.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
    } catch (_: Throwable) {
        null
    }

    private var enabledByUi = false
    private var hostResumed = false
    private var registered = false

    private val rotMatrix = FloatArray(9)
    private val orientation = FloatArray(3)
    private var filteredX = 0f
    private var filteredY = 0f
    private var lastEmitMs = 0L

    private val alpha = 0.14f
    private val minIntervalMs = 33L

    fun setEnabled(enabled: Boolean) {
        enabledByUi = enabled
        syncRegistration()
    }

    fun onHostResume() {
        hostResumed = true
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
        try {
            val shouldRun = enabledByUi && hostResumed
            if (shouldRun && !registered) {
                val sensor = rotSensor ?: accelSensor ?: return
                manager?.registerListener(this, sensor, SensorManager.SENSOR_DELAY_GAME)
                registered = true
            } else if (!shouldRun && registered) {
                manager?.unregisterListener(this)
                registered = false
            }
        } catch (_: Throwable) {
            registered = false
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

            if (event.sensor.type == Sensor.TYPE_GAME_ROTATION_VECTOR) {
                SensorManager.getRotationMatrixFromVector(rotMatrix, event.values)
                SensorManager.getOrientation(rotMatrix, orientation)
                val pitchDeg = Math.toDegrees(orientation[1].toDouble()).toFloat()
                val rollDeg = Math.toDegrees(orientation[2].toDouble()).toFloat()
                rawX = (rollDeg / 26f).coerceIn(-1f, 1f)
                // Handheld reading posture neutral ~ -42 deg pitch
                rawY = ((-pitchDeg - 42f) / 26f).coerceIn(-1f, 1f)
                sensorName = "game_rotation_vector"
            } else {
                val ax = event.values[0]
                val ay = event.values[1]
                val az = event.values[2]
                val norm = kotlin.math.sqrt((ax * ax + ay * ay + az * az).toDouble()).toFloat().coerceAtLeast(0.01f)
                val rollDeg = Math.toDegrees(atan2(-ax.toDouble(), az.toDouble())).toFloat()
                val pitchDeg = Math.toDegrees(asin((ay / norm).coerceIn(-1f, 1f).toDouble())).toFloat()
                rawX = (rollDeg / 28f).coerceIn(-1f, 1f)
                rawY = ((pitchDeg - 42f) / 28f).coerceIn(-1f, 1f)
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

    override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {
        // No-op.
    }
}
