package dev.zylo.eye

import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.util.Log
import android.view.Gravity
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import java.io.FileWriter
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlin.math.roundToInt

class MainActivity : TauriActivity() {
    companion object {
        private const val TAG = "ZyloMain"
    }

    private var thermalListener: Any? = null
    private var backCallback: OnBackPressedCallback? = null
    private var allowingExit = false

    private fun breadcrumb(step: String) {
        try {
            val f = File(getExternalFilesDir(null), "boot.log")
            FileWriter(f, true).use { it.write("${SimpleDateFormat("HH:mm:ss", Locale.US).format(Date())} $step\n") }
        } catch (_: Throwable) { }
    }

    private fun showCrashOnScreen(throwable: Throwable, prefix: String) {
        runOnUiThread {
            try {
                val scroll = ScrollView(this@MainActivity)
                val tv = TextView(this@MainActivity).apply {
                    text = "$prefix Crashed\n\n" +
                            "Time: ${SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())}\n" +
                            "Exception: ${throwable::class.java.name}\n" +
                            "Message: ${throwable.message}\n\n" +
                            throwable.stackTrace.joinToString("\n") { "  at $it" }
                    textSize = 14f
                    setTextColor(Color.parseColor("#F2EFE9"))
                    setBackgroundColor(Color.parseColor("#060709"))
                    gravity = Gravity.START
                    setPadding(48, 48, 48, 48)
                }
                scroll.addView(tv)
                val lp = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.MATCH_PARENT
                )
                setContentView(scroll, lp)
            } catch (_: Throwable) { }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        breadcrumb("1_onCreate_start")

        // Install global uncaught exception handler FIRST — captures any native/JNI crash
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            val timestamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date())
            val crashFile = File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: filesDir, "zylo_crash_$timestamp.txt")
            try {
                FileWriter(crashFile).use { out ->
                    out.write("Zylo Eye Crash Report\n")
                    out.write("Timestamp: $timestamp\n")
                    out.write("Thread: ${thread.name}\n")
                    out.write("Exception: ${throwable::class.java.name}\n")
                    out.write("Message: ${throwable.message}\n\n")
                    out.write("Stack Trace:\n")
                    throwable.printStackTrace(java.io.PrintWriter(out))
                }
            } catch (_: Throwable) { /* ignore file write failure */ }

            // Fallback: show crash on-screen if WebView hasn't taken over yet
            showCrashOnScreen(throwable, "Zylo Eye")
        }

        try {
            enableEdgeToEdge(
                statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
                navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            )
        } catch (t: Throwable) {
            Log.w(TAG, "enableEdgeToEdge failed: ${t.message}")
        }

        try {
            breadcrumb("2_super_onCreate_start")
            super.onCreate(savedInstanceState)
            breadcrumb("3_super_onCreate_ok")
        } catch (t: Throwable) {
            breadcrumb("3_super_onCreate_CRASH")
            showCrashOnScreen(t, "Zylo Eye")
            return
        }

        // Zero white flash during cold start / WebView init
        try {
            breadcrumb("4_bg_setup_start")
            window.decorView.setBackgroundColor(Color.parseColor("#060709"))
            window.setBackgroundDrawableResource(R.color.zylo_obsidian)
            breadcrumb("5_bg_setup_ok")
        } catch (t: Throwable) {
            Log.w(TAG, "window obsidian background setup failed: ${t.message}")
        }

        try {
            breadcrumb("6_insets_start")
            ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { view, insets ->
                try {
                    val density = view.resources.displayMetrics.density.coerceAtLeast(1f)
                    val bars = insets.getInsets(
                        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
                    )
                    val navOnly = insets.getInsets(WindowInsetsCompat.Type.navigationBars())
                    val tappable = insets.getInsets(WindowInsetsCompat.Type.tappableElement())
                    val ime = insets.getInsets(WindowInsetsCompat.Type.ime())

                    val navMode = when {
                        navOnly.bottom > 0 && tappable.bottom == 0 -> "gesture"
                        navOnly.bottom > 0 && tappable.bottom > 0 -> "buttons"
                        else -> "unknown"
                    }

                    val topDp = (bars.top / density).roundToInt()
                    val bottomDp = (bars.bottom / density).roundToInt()
                    val leftDp = (bars.left / density).roundToInt()
                    val rightDp = (bars.right / density).roundToInt()
                    val imeDp = (ime.bottom / density).roundToInt()

                    ZyloNativePlugin.instance?.updateInsets(
                        top = topDp,
                        bottom = bottomDp,
                        left = leftDp,
                        right = rightDp,
                        imeBottom = imeDp,
                        navMode = navMode,
                    )
                } catch (t: Throwable) {
                    Log.w(TAG, "insets listener error: ${t.message}")
                }
                insets
            }
            ViewCompat.requestApplyInsets(window.decorView)
        } catch (t: Throwable) {
            Log.w(TAG, "window insets listener registration failed: ${t.message}")
        }
        breadcrumb("7_insets_ok")

        try {
            val cb = object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    val plugin = ZyloNativePlugin.instance
                    if (allowingExit || plugin == null || !plugin.dispatchBackPressed()) {
                        allowingExit = false
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
            backCallback = cb
            onBackPressedDispatcher.addCallback(this, cb)
        } catch (t: Throwable) {
            Log.w(TAG, "back callback registration failed: ${t.message}")
        }
        breadcrumb("8_back_callback_ok")

        registerThermalListener()
        breadcrumb("9_thermal_ok")
    }

    override fun onStart() {
        super.onStart()
        breadcrumb("10_onStart")
    }

    override fun onResume() {
        breadcrumb("11_onResume")
        super.onResume()
        try {
            ZyloNativePlugin.instance?.dispatchLifecycle("foreground", currentThermalName(), isLowPower())
            ZyloNativePlugin.instance?.onHostResume()
        } catch (t: Throwable) {
            breadcrumb("11_onResume_CRASH: ${t.message}")
            Log.w(TAG, "onResume hook failed: ${t.message}")
        }
    }

    override fun onWebViewCreate(webView: android.webkit.WebView) {
        breadcrumb("12_onWebViewCreate")
        super.onWebViewCreate(webView)
        try {
            // Verify ZyloMotionSensor / ZyloNativePlugin aren't touching webView prematurely
            ZyloNativePlugin.instance?.emitEvent("zylo://webview-ready", org.json.JSONObject())
        } catch (t: Throwable) {
            breadcrumb("12_onWebViewCreate_CRASH: ${t.message}")
            Log.w(TAG, "onWebViewCreate hook failed: ${t.message}")
        }
    }

    override fun onPause() {
        try {
            ZyloNativePlugin.instance?.onHostPause()
            ZyloNativePlugin.instance?.dispatchLifecycle("paused", currentThermalName(), isLowPower())
        } catch (t: Throwable) {
            Log.w(TAG, "onPause hook failed: ${t.message}")
        }
        super.onPause()
    }

    override fun onStop() {
        try {
            ZyloNativePlugin.instance?.dispatchLifecycle("stopped", currentThermalName(), isLowPower())
        } catch (t: Throwable) {
            Log.w(TAG, "onStop hook failed: ${t.message}")
        }
        super.onStop()
    }

    override fun onDestroy() {
        unregisterThermalListener()
        super.onDestroy()
    }

    fun allowAppExit() {
        runOnUiThread {
            allowingExit = true
            finish()
        }
    }

    fun applyKeepScreenOn(enabled: Boolean) {
        runOnUiThread {
            try {
                if (enabled) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            } catch (t: Throwable) {
                Log.w(TAG, "applyKeepScreenOn failed: ${t.message}")
            }
        }
    }

    override fun onResume() {
        super.onResume()
        try {
            ZyloNativePlugin.instance?.dispatchLifecycle("foreground", currentThermalName(), isLowPower())
            ZyloNativePlugin.instance?.onHostResume()
        } catch (t: Throwable) {
            Log.w(TAG, "onResume hook failed: ${t.message}")
        }
    }

    override fun onPause() {
        try {
            ZyloNativePlugin.instance?.onHostPause()
            ZyloNativePlugin.instance?.dispatchLifecycle("paused", currentThermalName(), isLowPower())
        } catch (t: Throwable) {
            Log.w(TAG, "onPause hook failed: ${t.message}")
        }
        super.onPause()
    }

    override fun onStop() {
        try {
            ZyloNativePlugin.instance?.dispatchLifecycle("stopped", currentThermalName(), isLowPower())
        } catch (t: Throwable) {
            Log.w(TAG, "onStop hook failed: ${t.message}")
        }
        super.onStop()
    }

    override fun onDestroy() {
        unregisterThermalListener()
        super.onDestroy()
    }

    private fun isLowPower(): Boolean {
        return try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
            pm.isPowerSaveMode
        } catch (_: Throwable) {
            false
        }
    }

    private fun currentThermalName(): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return "unknown"
        return try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return "unknown"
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
        } catch (_: Throwable) {
            "unknown"
        }
    }

    private fun registerThermalListener() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            val listener = PowerManager.OnThermalStatusChangedListener { _ ->
                try {
                    ZyloNativePlugin.instance?.dispatchLifecycle("foreground", currentThermalName(), isLowPower())
                } catch (t: Throwable) {
                    Log.w(TAG, "thermal callback failed: ${t.message}")
                }
            }
            pm.addThermalStatusListener(mainExecutor, listener)
            thermalListener = listener
        } catch (t: Throwable) {
            Log.w(TAG, "registerThermalListener failed: ${t.message}")
        }
    }

    private fun unregisterThermalListener() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            val listener = thermalListener as? PowerManager.OnThermalStatusChangedListener ?: return
            pm.removeThermalStatusListener(listener)
        } catch (t: Throwable) {
            Log.w(TAG, "unregisterThermalListener failed: ${t.message}")
        } finally {
            thermalListener = null
        }
    }
}
