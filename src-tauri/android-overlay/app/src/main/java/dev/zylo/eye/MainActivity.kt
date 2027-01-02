package dev.zylo.eye

import android.content.Context
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.view.WindowManager
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import kotlin.math.roundToInt

class MainActivity : TauriActivity() {
    private var thermalListener: Any? = null
    private lateinit var backCallback: OnBackPressedCallback
    private var allowingExit = false

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(Color.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)

        // Zero white flash during cold start / WebView init
        window.decorView.setBackgroundColor(Color.parseColor("#060709"))
        window.setBackgroundDrawableResource(R.color.zylo_obsidian)

        ViewCompat.setOnApplyWindowInsetsListener(window.decorView) { view, insets ->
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
            insets
        }
        ViewCompat.requestApplyInsets(window.decorView)

        backCallback = object : OnBackPressedCallback(true) {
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
        onBackPressedDispatcher.addCallback(this, backCallback)

        registerThermalListener()
    }

    fun allowAppExit() {
        runOnUiThread {
            allowingExit = true
            finish()
        }
    }

    fun applyKeepScreenOn(enabled: Boolean) {
        runOnUiThread {
            if (enabled) {
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        ZyloNativePlugin.instance?.dispatchLifecycle("foreground", currentThermalName(), isLowPower())
        ZyloNativePlugin.instance?.onHostResume()
    }

    override fun onPause() {
        ZyloNativePlugin.instance?.onHostPause()
        ZyloNativePlugin.instance?.dispatchLifecycle("paused", currentThermalName(), isLowPower())
        super.onPause()
    }

    override fun onStop() {
        ZyloNativePlugin.instance?.dispatchLifecycle("stopped", currentThermalName(), isLowPower())
        super.onStop()
    }

    override fun onDestroy() {
        unregisterThermalListener()
        super.onDestroy()
    }

    private fun isLowPower(): Boolean {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
        return pm.isPowerSaveMode
    }

    private fun currentThermalName(): String {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return "unknown"
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return "unknown"
        return when (pm.currentThermalStatus) {
            PowerManager.THERMAL_STATUS_NONE,
            PowerManager.THERMAL_STATUS_LIGHT -> "nominal"
            PowerManager.THERMAL_STATUS_MODERATE -> "fair"
            PowerManager.THERMAL_STATUS_SEVERE -> "serious"
            PowerManager.THERMAL_STATUS_CRITICAL,
            PowerManager.THERMAL_STATUS_EMERGENCY,
            PowerManager.THERMAL_STATUS_SHUTDOWN -> "critical"
            else -> "unknown"
        }
    }

    private fun registerThermalListener() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        val listener = PowerManager.OnThermalStatusChangedListener { _ ->
            ZyloNativePlugin.instance?.dispatchLifecycle("foreground", currentThermalName(), isLowPower())
        }
        pm.addThermalStatusListener(listener)
        thermalListener = listener
    }

    private fun unregisterThermalListener() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        val listener = thermalListener as? PowerManager.OnThermalStatusChangedListener ?: return
        pm.removeThermalStatusListener(listener)
        thermalListener = null
    }
}
