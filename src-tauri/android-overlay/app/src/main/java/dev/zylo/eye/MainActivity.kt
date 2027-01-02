package dev.zylo.eye

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.PowerManager
import android.provider.DocumentsContract
import android.util.Log
import android.view.Gravity
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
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

        @Volatile
        var isActivityResumed: Boolean = false
            private set
    }

    private var thermalListener: Any? = null
    private var backCallback: OnBackPressedCallback? = null
    private var allowingExit = false

    private var safDocsLauncher: ActivityResultLauncher<Intent>? = null
    private var safTreeLauncher: ActivityResultLauncher<Intent>? = null
    private var safExportLauncher: ActivityResultLauncher<Intent>? = null
    private var safModelLauncher: ActivityResultLauncher<Intent>? = null

    private var pendingDocsCallback: ((List<Uri>) -> Unit)? = null
    private var pendingTreeCallback: ((Uri?) -> Unit)? = null
    private var pendingExportCallback: ((Uri?) -> Unit)? = null
    private var pendingModelCallback: ((Uri?) -> Unit)? = null

    private fun showCrashOnScreen(throwable: Throwable, prefix: String) {
        runOnUiThread {
            try {
                val scroll = ScrollView(this@MainActivity).apply {
                    setBackgroundColor(Color.parseColor("#060709"))
                }
                val tv = TextView(this@MainActivity).apply {
                    text = "$prefix encountered a fatal error\n\n" +
                        "Time: ${SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())}\n" +
                        "Type: ${throwable::class.java.simpleName}\n" +
                        "Detail: ${throwable.message}\n\n" +
                        throwable.stackTrace.take(18).joinToString("\n") { "  at $it" }
                    textSize = 13f
                    setTextColor(Color.parseColor("#F2EFE9"))
                    setBackgroundColor(Color.parseColor("#060709"))
                    gravity = Gravity.START
                    setPadding(48, 128, 48, 96)
                }
                ViewCompat.setOnApplyWindowInsetsListener(scroll) { v, insets ->
                    val bars = insets.getInsets(
                        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
                    )
                    v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                    insets
                }
                scroll.addView(tv)
                val lp = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.MATCH_PARENT,
                )
                setContentView(scroll, lp)
            } catch (_: Throwable) { }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // Capture fatal uncaught crashes cleanly on screen without routine log files.
        val prevHandler = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            try {
                val timestamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date())
                val dir = File(filesDir, "crashes").apply { mkdirs() }
                val crashFile = File(dir, "zylo_crash_$timestamp.txt")
                FileWriter(crashFile).use { out ->
                    out.write("Zylo Crash Report\n")
                    out.write("Timestamp: $timestamp\n")
                    out.write("Thread: ${thread.name}\n")
                    out.write("Exception: ${throwable::class.java.name}\n")
                    out.write("Message: ${throwable.message}\n\n")
                    throwable.printStackTrace(java.io.PrintWriter(out))
                }
            } catch (_: Throwable) { }
            showCrashOnScreen(throwable, "Zylo")
            prevHandler?.uncaughtException(thread, throwable)
        }

        // Register SAF ActivityResultLaunchers strictly before STARTED.
        safDocsLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
            val cb = pendingDocsCallback
            pendingDocsCallback = null
            if (cb == null) return@registerForActivityResult
            if (res.resultCode != RESULT_OK || res.data == null) {
                cb(emptyList())
                return@registerForActivityResult
            }
            val data = res.data!!
            val uris = ArrayList<Uri>()
            val clip = data.clipData
            if (clip != null) {
                for (i in 0 until clip.itemCount) {
                    clip.getItemAt(i)?.uri?.let { uris.add(it) }
                }
            } else {
                data.data?.let { uris.add(it) }
            }
            for (u in uris) {
                tryTakePersistableRead(u, data.flags)
            }
            cb(uris)
        }

        safTreeLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
            val cb = pendingTreeCallback
            pendingTreeCallback = null
            if (cb == null) return@registerForActivityResult
            val uri = if (res.resultCode == RESULT_OK) res.data?.data else null
            if (uri != null && res.data != null) {
                tryTakePersistableRead(uri, res.data!!.flags)
            }
            cb(uri)
        }

        safExportLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
            val cb = pendingExportCallback
            pendingExportCallback = null
            if (cb == null) return@registerForActivityResult
            val uri = if (res.resultCode == RESULT_OK) res.data?.data else null
            cb(uri)
        }

        safModelLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
            val cb = pendingModelCallback
            pendingModelCallback = null
            if (cb == null) return@registerForActivityResult
            val uri = if (res.resultCode == RESULT_OK) res.data?.data else null
            if (uri != null && res.data != null) {
                tryTakePersistableRead(uri, res.data!!.flags)
            }
            cb(uri)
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
            super.onCreate(savedInstanceState)
        } catch (t: Throwable) {
            showCrashOnScreen(t, "Zylo")
            return
        }

        // Zero white flash during cold start / WebView init
        try {
            window.decorView.setBackgroundColor(Color.parseColor("#060709"))
            window.setBackgroundDrawableResource(R.color.zylo_obsidian)
        } catch (t: Throwable) {
            Log.w(TAG, "obsidian window setup failed: ${t.message}")
        }

        try {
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

                    ZyloNativePlugin.instance?.updateInsets(
                        top = (bars.top / density).roundToInt(),
                        bottom = (bars.bottom / density).roundToInt(),
                        left = (bars.left / density).roundToInt(),
                        right = (bars.right / density).roundToInt(),
                        imeBottom = (ime.bottom / density).roundToInt(),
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

        registerThermalListener()
    }

    private fun tryTakePersistableRead(uri: Uri, flags: Int) {
        try {
            val takeFlags = flags and Intent.FLAG_GRANT_READ_URI_PERMISSION
            if (takeFlags != 0) {
                // Respect Android 11+ 512-grant cap gracefully.
                val existing = contentResolver.persistedUriPermissions
                if (existing.size < 480) {
                    contentResolver.takePersistableUriPermission(uri, takeFlags)
                }
            }
        } catch (_: SecurityException) {
            // Self-provider or non-persistable URIs are safe to read transiently.
        } catch (_: Throwable) {
        }
    }

    fun launchSafDocuments(callback: (List<Uri>) -> Unit) {
        runOnUiThread {
            pendingDocsCallback = callback
            try {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                    putExtra(
                        Intent.EXTRA_MIME_TYPES,
                        arrayOf("application/json", "image/png", "text/plain", "text/markdown", "*/*"),
                    )
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
                }
                val launcher = safDocsLauncher
                if (launcher != null) {
                    launcher.launch(intent)
                } else {
                    pendingDocsCallback = null
                    callback(emptyList())
                }
            } catch (_: Throwable) {
                pendingDocsCallback = null
                callback(emptyList())
            }
        }
    }

    fun launchSafFolder(callback: (Uri?) -> Unit) {
        runOnUiThread {
            pendingTreeCallback = callback
            try {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
                }
                val launcher = safTreeLauncher
                if (launcher != null) {
                    launcher.launch(intent)
                } else {
                    pendingTreeCallback = null
                    callback(null)
                }
            } catch (_: Throwable) {
                pendingTreeCallback = null
                callback(null)
            }
        }
    }

    fun launchSafExport(fileName: String, mimeType: String, callback: (Uri?) -> Unit) {
        runOnUiThread {
            pendingExportCallback = callback
            try {
                val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = mimeType.ifBlank { "application/json" }
                    putExtra(Intent.EXTRA_TITLE, fileName.ifBlank { "zylo-export.json" })
                }
                val launcher = safExportLauncher
                if (launcher != null) {
                    launcher.launch(intent)
                } else {
                    pendingExportCallback = null
                    callback(null)
                }
            } catch (_: Throwable) {
                pendingExportCallback = null
                callback(null)
            }
        }
    }

    fun launchSafModel(callback: (Uri?) -> Unit) {
        runOnUiThread {
            pendingModelCallback = callback
            try {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
                }
                val launcher = safModelLauncher
                if (launcher != null) {
                    launcher.launch(intent)
                } else {
                    pendingModelCallback = null
                    callback(null)
                }
            } catch (_: Throwable) {
                pendingModelCallback = null
                callback(null)
            }
        }
    }

    override fun onResume() {
        isActivityResumed = true
        super.onResume()
        try {
            ZyloNativePlugin.instance?.dispatchLifecycle("foreground", currentThermalName(), isLowPower())
            ZyloNativePlugin.instance?.onHostResume()
        } catch (t: Throwable) {
            Log.w(TAG, "onResume hook failed: ${t.message}")
        }
    }

    override fun onWebViewCreate(webView: android.webkit.WebView) {
        super.onWebViewCreate(webView)
        try {
            ZyloNativePlugin.instance?.emitEvent("zylo://webview-ready", app.tauri.plugin.JSObject())
        } catch (t: Throwable) {
            Log.w(TAG, "onWebViewCreate hook failed: ${t.message}")
        }
    }

    override fun onPause() {
        isActivityResumed = false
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
        isActivityResumed = false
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
