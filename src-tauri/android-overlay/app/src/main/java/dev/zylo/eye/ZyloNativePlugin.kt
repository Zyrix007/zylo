package dev.zylo.eye

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.StatFs
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class SetEventChannelArgs {
    lateinit var channel: Channel
}

@InvokeArg
class EnabledArgs {
    var enabled: Boolean = false
}

@InvokeArg
class KeyArgs {
    lateinit var key: String
}

@InvokeArg
class VaultSetArgs {
    lateinit var key: String
    lateinit var secret: String
}

@InvokeArg
class StreamNoticeArgs {
    var title: String = "Zylo active stream"
    var text: String = "Receiving response on device."
}

@TauriPlugin
class ZyloNativePlugin(private val activity: Activity) : Plugin(activity) {
    private val keystore: ZyloKeystore? by lazy {
        try {
            ZyloKeystore(activity.applicationContext)
        } catch (t: Throwable) {
            android.util.Log.w("ZyloPlugin", "ZyloKeystore init failed: ${t.message}")
            null
        }
    }
    private val motion: ZyloMotionSensor? by lazy {
        try {
            ZyloMotionSensor(activity.applicationContext) { gx, gy, sensor, tsMs ->
                val payload = JSObject().apply {
                    put("gx", gx.toDouble())
                    put("gy", gy.toDouble())
                    put("sensor", sensor)
                    put("timestampMs", tsMs)
                }
                emitEvent("zylo://motion-tilt", payload)
            }
        } catch (t: Throwable) {
            android.util.Log.w("ZyloPlugin", "ZyloMotionSensor init failed: ${t.message}")
            null
        }
    }

    @Volatile
    private var eventChannel: Channel? = null

    @Volatile
    private var latestInsets = JSObject().apply {
        put("top", 0)
        put("bottom", 0)
        put("left", 0)
        put("right", 0)
        put("imeBottom", 0)
        put("navMode", "unknown")
    }

    init {
        instance = this
    }

    companion object {
        @Volatile
        var instance: ZyloNativePlugin? = null
    }

    internal fun emitEvent(name: String, payload: JSObject) {
        val ch = eventChannel ?: return
        val envelope = JSObject().apply {
            put("event", name)
            put("payload", payload)
        }
        try {
            ch.send(envelope)
        } catch (_: Throwable) {
            // Ignore transient shutdown send errors.
        }
    }

    fun updateInsets(top: Int, bottom: Int, left: Int, right: Int, imeBottom: Int, navMode: String) {
        val obj = JSObject().apply {
            put("top", top)
            put("bottom", bottom)
            put("left", left)
            put("right", right)
            put("imeBottom", imeBottom)
            put("navMode", navMode)
        }
        latestInsets = obj
        emitEvent("zylo://insets", obj)
    }

    fun dispatchBackPressed(): Boolean {
        if (eventChannel == null) return false
        emitEvent("zylo://back-pressed", JSObject())
        return true
    }

    fun dispatchLifecycle(state: String, thermal: String, lowPower: Boolean) {
        val obj = JSObject().apply {
            put("state", state)
            put("thermal", thermal)
            put("lowPower", lowPower)
        }
        emitEvent("zylo://lifecycle", obj)
    }

    fun onHostResume() {
        try {
            motion?.onHostResume()
        } catch (_: Throwable) {
        }
    }

    fun onHostPause() {
        try {
            motion?.onHostPause()
        } catch (_: Throwable) {
        }
    }

    override fun onDestroy() {
        try {
            motion?.stop()
        } catch (_: Throwable) {
        }
        if (instance === this) {
            instance = null
        }
        super.onDestroy()
    }

    @Command
    fun setEventChannel(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(SetEventChannelArgs::class.java)
            eventChannel = args.channel
            // Push immediately available insets after channel attaches.
            emitEvent("zylo://insets", latestInsets)
            invoke.resolve()
        } catch (t: Throwable) {
            android.util.Log.w("ZyloPlugin", "setEventChannel failed: ${t.message}")
            invoke.reject("setEventChannel failed: ${t.message}")
        }
    }

    @Command
    fun getSystemInsets(invoke: Invoke) {
        invoke.resolve(latestInsets)
    }

    @Command
    fun setKeepScreenOn(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(EnabledArgs::class.java)
            (activity as? MainActivity)?.applyKeepScreenOn(args.enabled)
            invoke.resolve(JSObject().apply { put("ok", true) })
        } catch (t: Throwable) {
            invoke.reject("setKeepScreenOn failed: ${t.message}")
        }
    }

    @Command
    fun setMotionTiltEnabled(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(EnabledArgs::class.java)
            motion?.setEnabled(args.enabled)
            invoke.resolve(JSObject().apply { put("ok", true) })
        } catch (t: Throwable) {
            invoke.resolve(JSObject().apply { put("ok", false) })
        }
    }

    @Command
    fun appExitAllowed(invoke: Invoke) {
        try {
            (activity as? MainActivity)?.allowAppExit() ?: activity.runOnUiThread { activity.finish() }
        } catch (_: Throwable) {
        }
        invoke.resolve(JSObject().apply { put("ok", true) })
    }

    @Command
    fun vaultSet(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(VaultSetArgs::class.java)
            val ok = keystore?.set(args.key, args.secret) ?: false
            invoke.resolve(JSObject().apply { put("ok", ok) })
        } catch (t: Throwable) {
            invoke.resolve(JSObject().apply { put("ok", false) })
        }
    }

    @Command
    fun vaultHas(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(KeyArgs::class.java)
            invoke.resolve(JSObject().apply { put("ok", keystore?.has(args.key) ?: false) })
        } catch (_: Throwable) {
            invoke.resolve(JSObject().apply { put("ok", false) })
        }
    }

    @Command
    fun vaultDelete(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(KeyArgs::class.java)
            keystore?.delete(args.key)
            invoke.resolve(JSObject().apply { put("ok", true) })
        } catch (_: Throwable) {
            invoke.resolve(JSObject().apply { put("ok", false) })
        }
    }

    @Command
    fun vaultGetInternal(invoke: Invoke) {
        // Called strictly by Rust `native_plugin.rs`, never exposed to WebView JS.
        try {
            val args = invoke.parseArgs(KeyArgs::class.java)
            val secret = keystore?.get(args.key)
            val reply = JSObject().apply {
                if (secret != null) put("secret", secret) else put("secret", org.json.JSONObject.NULL)
            }
            invoke.resolve(reply)
        } catch (_: Throwable) {
            invoke.resolve(JSObject().apply { put("secret", org.json.JSONObject.NULL) })
        }
    }

    @Command
    fun startForegroundStream(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(StreamNoticeArgs::class.java)
            val intent = Intent(activity.applicationContext, ZyloForegroundService::class.java).apply {
                action = ZyloForegroundService.ACTION_START
                putExtra(ZyloForegroundService.EXTRA_TITLE, args.title)
                putExtra(ZyloForegroundService.EXTRA_TEXT, args.text)
            }
            ContextCompat.startForegroundService(activity.applicationContext, intent)
        } catch (_: Throwable) {
            // Best-effort FGS start (e.g., restricted background start states).
        }
        invoke.resolve(JSObject().apply { put("ok", true) })
    }

    @Command
    fun stopForegroundStream(invoke: Invoke) {
        try {
            val intent = Intent(activity.applicationContext, ZyloForegroundService::class.java).apply {
                action = ZyloForegroundService.ACTION_STOP
            }
            activity.applicationContext.startService(intent)
        } catch (_: Throwable) {
            // Ignore when service already stopped.
        }
        invoke.resolve(JSObject().apply { put("ok", true) })
    }

    @Command
    fun probeHardware(invoke: Invoke) {
        val ctx = activity.applicationContext
        val am = try {
            ctx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        } catch (_: Throwable) {
            null
        }
        val pm = try {
            ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
        } catch (_: Throwable) {
            null
        }
        val ramBytes = try {
            if (am != null) {
                val memInfo = ActivityManager.MemoryInfo()
                am.getMemoryInfo(memInfo)
                memInfo.totalMem
            } else null
        } catch (_: Throwable) {
            null
        }

        val availStorage = try {
            val stat = StatFs(Environment.getDataDirectory().path)
            stat.availableBytes
        } catch (_: Throwable) {
            null
        }

        val batteryIntent = try {
            ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        } catch (_: Throwable) {
            null
        }
        val level = batteryIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = batteryIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        val batteryPct = if (level >= 0 && scale > 0) ((level * 100) / scale).coerceIn(0, 100) else null
        val status = batteryIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL

        val thermal = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && pm != null) {
                when (pm.currentThermalStatus) {
                    PowerManager.THERMAL_STATUS_NONE,
                    PowerManager.THERMAL_STATUS_LIGHT -> "nominal"
                    PowerManager.THERMAL_STATUS_MODERATE -> "fair"
                    PowerManager.THERMAL_STATUS_SEVERE -> "serious"
                    PowerManager.THERMAL_STATUS_CRITICAL,
                    PowerManager.THERMAL_STATUS_EMERGENCY,
                    PowerManager.THERMAL_STATUS_SHUTDOWN -> "critical"
                    else -> "unknown"
                }
            } else {
                "unknown"
            }
        } catch (_: Throwable) {
            "unknown"
        }

        val soc = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                Build.SOC_MODEL.takeIf { it.isNotBlank() && it != "unknown" } ?: Build.HARDWARE
            } else {
                Build.HARDWARE
            }
        } catch (_: Throwable) {
            "Android SoC"
        }

        val glesVer = try {
            am?.deviceConfigurationInfo?.glEsVersion
        } catch (_: Throwable) {
            null
        }
        val vulkan = try {
            ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_VULKAN_HARDWARE_VERSION)
        } catch (_: Throwable) {
            false
        }
        val graphicsBackend = if (glesVer != null && glesVer.startsWith("3")) "webgl2" else "canvas2d"
        val lowPower = try {
            pm?.isPowerSaveMode ?: false
        } catch (_: Throwable) {
            false
        }

        val out = JSObject().apply {
            put("source", "tauri")
            put("soc", soc ?: "Android SoC")
            put("apiLevel", Build.VERSION.SDK_INT)
            if (ramBytes != null) put("ramBytes", ramBytes)
            if (availStorage != null) put("availStorageBytes", availStorage)
            if (batteryPct != null) put("batteryPct", batteryPct)
            put("charging", charging)
            put("thermal", thermal)
            put("graphicsBackend", graphicsBackend)
            put("vulkanSupported", vulkan)
            if (glesVer != null) put("glesVersion", glesVer)
            put("lowPower", lowPower)
        }
        invoke.resolve(out)
    }
}
