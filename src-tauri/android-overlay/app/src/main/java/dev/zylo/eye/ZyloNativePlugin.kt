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
    private val keystore = ZyloKeystore(activity.applicationContext)
    private val motion = ZyloMotionSensor(activity.applicationContext) { gx, gy, sensor, tsMs ->
        val payload = JSObject().apply {
            put("gx", gx.toDouble())
            put("gy", gy.toDouble())
            put("sensor", sensor)
            put("timestampMs", tsMs)
        }
        emitEvent("zylo://motion-tilt", payload)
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

    private fun emitEvent(name: String, payload: JSObject) {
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
        motion.onHostResume()
    }

    fun onHostPause() {
        motion.onHostPause()
    }

    override fun onDestroy() {
        motion.stop()
        if (instance === this) {
            instance = null
        }
        super.onDestroy()
    }

    @Command
    fun setEventChannel(invoke: Invoke) {
        val args = invoke.parseArgs(SetEventChannelArgs::class.java)
        eventChannel = args.channel
        // Push immediately available insets after channel attaches.
        emitEvent("zylo://insets", latestInsets)
        invoke.resolve()
    }

    @Command
    fun getSystemInsets(invoke: Invoke) {
        invoke.resolve(latestInsets)
    }

    @Command
    fun setKeepScreenOn(invoke: Invoke) {
        val args = invoke.parseArgs(EnabledArgs::class.java)
        (activity as? MainActivity)?.applyKeepScreenOn(args.enabled)
        invoke.resolve(JSObject().apply { put("ok", true) })
    }

    @Command
    fun setMotionTiltEnabled(invoke: Invoke) {
        val args = invoke.parseArgs(EnabledArgs::class.java)
        motion.setEnabled(args.enabled)
        invoke.resolve(JSObject().apply { put("ok", true) })
    }

    @Command
    fun appExitAllowed(invoke: Invoke) {
        (activity as? MainActivity)?.allowAppExit() ?: activity.runOnUiThread { activity.finish() }
        invoke.resolve(JSObject().apply { put("ok", true) })
    }

    @Command
    fun vaultSet(invoke: Invoke) {
        val args = invoke.parseArgs(VaultSetArgs::class.java)
        val ok = keystore.set(args.key, args.secret)
        invoke.resolve(JSObject().apply { put("ok", ok) })
    }

    @Command
    fun vaultHas(invoke: Invoke) {
        val args = invoke.parseArgs(KeyArgs::class.java)
        invoke.resolve(JSObject().apply { put("ok", keystore.has(args.key)) })
    }

    @Command
    fun vaultDelete(invoke: Invoke) {
        val args = invoke.parseArgs(KeyArgs::class.java)
        keystore.delete(args.key)
        invoke.resolve(JSObject().apply { put("ok", true) })
    }

    @Command
    fun vaultGetInternal(invoke: Invoke) {
        // Called strictly by Rust `native_plugin.rs`, never exposed to WebView JS.
        val args = invoke.parseArgs(KeyArgs::class.java)
        val secret = keystore.get(args.key)
        val reply = JSObject().apply {
            if (secret != null) put("secret", secret) else put("secret", org.json.JSONObject.NULL)
        }
        invoke.resolve(reply)
    }

    @Command
    fun startForegroundStream(invoke: Invoke) {
        val args = invoke.parseArgs(StreamNoticeArgs::class.java)
        try {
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
        val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val memInfo = ActivityManager.MemoryInfo()
        val ramBytes = if (am != null) {
            am.getMemoryInfo(memInfo)
            memInfo.totalMem
        } else null

        val availStorage = try {
            val stat = StatFs(Environment.getDataDirectory().path)
            stat.availableBytes
        } catch (_: Throwable) {
            null
        }

        val batteryIntent = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = batteryIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = batteryIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        val batteryPct = if (level >= 0 && scale > 0) ((level * 100) / scale).coerceIn(0, 100) else null
        val status = batteryIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL

        val thermal = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && pm != null) {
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

        val soc = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Build.SOC_MODEL.takeIf { it.isNotBlank() && it != "unknown" } ?: Build.HARDWARE
        } else {
            Build.HARDWARE
        }

        val glesVer = am?.deviceConfigurationInfo?.glEsVersion
        val vulkan = ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_VULKAN_HARDWARE_VERSION)
        val graphicsBackend = if (glesVer != null && glesVer.startsWith("3")) "webgl2" else "canvas2d"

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
            put("lowPower", pm?.isPowerSaveMode ?: false)
        }
        invoke.resolve(out)
    }
}
