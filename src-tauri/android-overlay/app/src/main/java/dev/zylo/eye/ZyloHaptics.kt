package dev.zylo.eye

import android.app.Activity
import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.HapticFeedbackConstants

/**
 * Calibrated Android 15/16 (`targetSdk 36`) haptic engine:
 * - Standard UI ticks use `HapticFeedbackConstants` on the decorView so the OS
 *   touch-feedback toggle and OEM tuning are honored automatically.
 * - Richer instrument cues use API 36 `BasicEnvelopeBuilder` (when supported),
 *   API 30+ `VibrationEffect.Composition` guarded strictly by `areAllPrimitivesSupported()`
 *   (unsupported primitives otherwise silently cancel the entire composition),
 *   or API 29 `createPredefined()`.
 */
object ZyloHaptics {
    private fun getVibrator(context: Context): Vibrator? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val vm = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                vm?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
        } catch (_: Throwable) {
            null
        }
    }

    fun play(activity: Activity, kind: String): Boolean {
        val vib = getVibrator(activity.applicationContext)
        val decor = activity.window?.decorView
        return try {
            when (kind) {
                "selection" -> {
                    val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                        HapticFeedbackConstants.SEGMENT_TICK
                    } else {
                        HapticFeedbackConstants.CLOCK_TICK
                    }
                    performViewHaptic(decor, code) || playPredefined(vib, VibrationEffect.EFFECT_TICK)
                }
                "light" -> {
                    performViewHaptic(decor, HapticFeedbackConstants.VIRTUAL_KEY) ||
                        playComposed(
                            vib,
                            intArrayOf(VibrationEffect.Composition.PRIMITIVE_LOW_TICK),
                            floatArrayOf(0.55f),
                            intArrayOf(0),
                            VibrationEffect.EFFECT_TICK,
                        )
                }
                "medium" -> {
                    playEnvelope(
                        vib,
                        sharpness = 0.72f,
                        points = arrayOf(
                            floatArrayOf(0.65f, 0.75f, 12f),
                            floatArrayOf(0.0f, 0.4f, 18f),
                        ),
                    ) || playComposed(
                        vib,
                        intArrayOf(VibrationEffect.Composition.PRIMITIVE_CLICK),
                        floatArrayOf(0.75f),
                        intArrayOf(0),
                        VibrationEffect.EFFECT_CLICK,
                    )
                }
                "heavy" -> {
                    playComposed(
                        vib,
                        intArrayOf(VibrationEffect.Composition.PRIMITIVE_THUD),
                        floatArrayOf(0.9f),
                        intArrayOf(0),
                        VibrationEffect.EFFECT_HEAVY_CLICK,
                    )
                }
                "success" -> {
                    val okView = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        performViewHaptic(decor, HapticFeedbackConstants.CONFIRM)
                    } else {
                        false
                    }
                    playComposed(
                        vib,
                        intArrayOf(
                            VibrationEffect.Composition.PRIMITIVE_QUICK_RISE,
                            VibrationEffect.Composition.PRIMITIVE_CLICK,
                        ),
                        floatArrayOf(0.45f, 0.85f),
                        intArrayOf(0, 38),
                        VibrationEffect.EFFECT_DOUBLE_CLICK,
                    ) || okView
                }
                "warning" -> {
                    val okView = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        performViewHaptic(decor, HapticFeedbackConstants.REJECT)
                    } else {
                        false
                    }
                    playComposed(
                        vib,
                        intArrayOf(
                            VibrationEffect.Composition.PRIMITIVE_TICK,
                            VibrationEffect.Composition.PRIMITIVE_THUD,
                        ),
                        floatArrayOf(0.7f, 0.8f),
                        intArrayOf(0, 44),
                        VibrationEffect.EFFECT_HEAVY_CLICK,
                    ) || okView
                }
                else -> performViewHaptic(decor, HapticFeedbackConstants.CLOCK_TICK)
            }
        } catch (_: Throwable) {
            false
        }
    }

    private fun performViewHaptic(view: android.view.View?, constant: Int): Boolean {
        if (view == null) return false
        var played = false
        view.post {
            try {
                view.performHapticFeedback(constant)
            } catch (_: Throwable) {
            }
        }
        played = true
        return played
    }

    private fun playEnvelope(
        vib: Vibrator?,
        sharpness: Float,
        points: Array<FloatArray>,
    ): Boolean {
        if (vib == null || !vib.hasVibrator()) return false
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.BAKLAVA) return false
        return try {
            if (!vib.areEnvelopeEffectsSupported()) return false
            val builder = VibrationEffect.BasicEnvelopeBuilder()
                .setInitialSharpness(sharpness.coerceIn(0f, 1f))
            for (pt in points) {
                builder.addControlPoint(pt[0], pt[1], pt[2].toLong())
            }
            vib.vibrate(builder.build())
            true
        } catch (_: Throwable) {
            false
        }
    }

    private fun playComposed(
        vib: Vibrator?,
        primitives: IntArray,
        scales: FloatArray,
        delays: IntArray,
        fallbackEffect: Int,
    ): Boolean {
        if (vib == null || !vib.hasVibrator()) return false
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            try {
                if (vib.areAllPrimitivesSupported(*primitives)) {
                    val comp = VibrationEffect.startComposition()
                    for (i in primitives.indices) {
                        comp.addPrimitive(primitives[i], scales[i], delays[i])
                    }
                    vib.vibrate(comp.compose())
                    return true
                }
            } catch (_: Throwable) {
            }
        }
        return playPredefined(vib, fallbackEffect)
    }

    private fun playPredefined(vib: Vibrator?, effectId: Int): Boolean {
        if (vib == null || !vib.hasVibrator()) return false
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                vib.vibrate(VibrationEffect.createPredefined(effectId))
            } else {
                @Suppress("DEPRECATION")
                vib.vibrate(10L)
            }
            true
        } catch (_: Throwable) {
            false
        }
    }
}
