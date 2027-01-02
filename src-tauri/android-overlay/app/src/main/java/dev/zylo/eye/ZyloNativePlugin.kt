package dev.zylo.eye

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.StatFs
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Channel
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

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
class HapticArgs {
    var kind: String = "selection"
}

@InvokeArg
class StreamNoticeArgs {
    var title: String = "Zylo active stream"
    var text: String = "Receiving response on device."
}

@InvokeArg
class SafExportArgs {
    var fileName: String = "zylo-export.json"
    var mimeType: String = "application/json"
    var content: String = ""
}

@InvokeArg
class LanRegisterArgs {
    var serviceName: String = "Zylo Live"
    var port: Int = 0
}

@InvokeArg
class OpenUrlArgs {
    var url: String = ""
}

@InvokeArg
class LiteRtLoadArgs {
    var modelPath: String = ""
    var backend: String = "gpu"
    var maxNumTokens: Int = 4096
}

@InvokeArg
class LiteRtFileArgs {
    var fileName: String = ""
}

@InvokeArg
class LiteRtStreamIdArgs {
    var streamId: String = ""
}

@InvokeArg
class LiteRtGenerateArgs {
    var streamId: String = ""
    var systemPrompt: String = ""
    var userPrompt: String = ""
    var temperature: Double = 0.7
    var topK: Int = 40
    var seed: Int = 42
    var maxOutputTokens: Int = 1024
    var enableThinking: Boolean = false
}

@TauriPlugin
class ZyloNativePlugin(private val activity: Activity) : Plugin(activity) {
    companion object {
        @Volatile
        var instance: ZyloNativePlugin? = null

        private const val MAX_FILE_BYTES = 16L * 1024L * 1024L
        private const val MAX_TOTAL_BYTES = 64L * 1024L * 1024L
        private const val MAX_FILES = 500
        private const val MAX_DEPTH = 10
    }

    private val keystore: ZyloKeystore? by lazy {
        try {
            ZyloKeystore(activity.applicationContext)
        } catch (_: Throwable) {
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
            }.also {
                // Critical cold-boot race fix: if MainActivity.onResume() ran BEFORE plugin init,
                // sync resumed state immediately so gyro starts without requiring background/reopen.
                if (MainActivity.isActivityResumed) {
                    it.onHostResume()
                }
            }
        } catch (_: Throwable) {
            null
        }
    }

    private val nsd: ZyloNsdHelper? by lazy {
        try {
            ZyloNsdHelper(activity.applicationContext) { ev, payload ->
                emitEvent(ev, payload)
            }
        } catch (_: Throwable) {
            null
        }
    }

    private val litert: ZyloLiteRtLmEngine? by lazy {
        try {
            ZyloLiteRtLmEngine(activity.applicationContext) { ev, payload ->
                emitEvent(ev, payload)
            }
        } catch (_: Throwable) {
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

    internal fun emitEvent(name: String, payload: JSObject) {
        val ch = eventChannel ?: return
        val envelope = JSObject().apply {
            put("event", name)
            put("payload", payload)
        }
        try {
            ch.send(envelope)
        } catch (_: Throwable) {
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
        try { motion?.stop() } catch (_: Throwable) {}
        try { nsd?.shutdown() } catch (_: Throwable) {}
        try { litert?.shutdown() } catch (_: Throwable) {}
        if (instance === this) instance = null
        super.onDestroy()
    }

    @Command
    fun setEventChannel(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(SetEventChannelArgs::class.java)
            eventChannel = args.channel
            emitEvent("zylo://insets", latestInsets)
            if (MainActivity.isActivityResumed) {
                motion?.onHostResume()
            }
            invoke.resolve()
        } catch (t: Throwable) {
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
            val m = motion
            if (m != null && MainActivity.isActivityResumed) {
                m.onHostResume()
            }
            m?.setEnabled(args.enabled)
            invoke.resolve(JSObject().apply { put("ok", m != null) })
        } catch (_: Throwable) {
            invoke.resolve(JSObject().apply { put("ok", false) })
        }
    }

    @Command
    fun recenterMotion(invoke: Invoke) {
        try {
            motion?.recenter()
            invoke.resolve(JSObject().apply { put("ok", true) })
        } catch (_: Throwable) {
            invoke.resolve(JSObject().apply { put("ok", false) })
        }
    }

    @Command
    fun hapticCalibrated(invoke: Invoke) {
        val ok = try {
            val args = invoke.parseArgs(HapticArgs::class.java)
            ZyloHaptics.play(activity, args.kind)
        } catch (_: Throwable) {
            false
        }
        invoke.resolve(JSObject().apply { put("ok", ok) })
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
        } catch (_: Throwable) {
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
        // Strictly called by Rust `native_plugin.rs`, never exposed via invoke_handler to JS.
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
    fun vaultStatus(invoke: Invoke) {
        val level = try {
            keystore?.probeSecurityLevel() ?: "unavailable"
        } catch (_: Throwable) {
            "unknown"
        }
        val strongBox = level == "strongbox"
        invoke.resolve(JSObject().apply {
            put("scheme", "android_keystore_aes256_gcm")
            put("securityLevel", level)
            put("strongBoxBacked", strongBox)
            put("available", keystore != null)
        })
    }

    @Command
    fun getFilesDir(invoke: Invoke) {
        invoke.resolve(JSObject().apply {
            put("path", activity.filesDir.absolutePath)
        })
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
        }
        invoke.resolve(JSObject().apply { put("ok", true) })
    }

    @Command
    fun postObserverNotification(invoke: Invoke) {
        val ok = try {
            val args = invoke.parseArgs(StreamNoticeArgs::class.java)
            ZyloForegroundService.postObserverNotice(activity.applicationContext, args.title, args.text)
        } catch (_: Throwable) {
            false
        }
        invoke.resolve(JSObject().apply { put("ok", ok) })
    }

    @Command
    fun openExternalUrl(invoke: Invoke) {
        val ok = try {
            val args = invoke.parseArgs(OpenUrlArgs::class.java)
            val uri = Uri.parse(args.url.trim())
            if (uri.scheme == "https") {
                val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                activity.startActivity(intent)
                true
            } else {
                false
            }
        } catch (_: Throwable) {
            false
        }
        invoke.resolve(JSObject().apply { put("ok", ok) })
    }

    // --- SAF Importer (content:// byte-copy pipe with strict caps) ---

    private fun queryDisplayNameAndWritable(uri: Uri): Pair<String, Boolean> {
        var name = "import.bin"
        var writable = false
        try {
            activity.contentResolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME, DocumentsContract.Document.COLUMN_FLAGS),
                null,
                null,
                null,
            )?.use { c ->
                if (c.moveToFirst()) {
                    val idxName = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idxName >= 0) {
                        val n = c.getString(idxName)
                        if (!n.isNullOrBlank()) name = sanitizeSegment(n)
                    }
                    val idxFlags = c.getColumnIndex(DocumentsContract.Document.COLUMN_FLAGS)
                    if (idxFlags >= 0) {
                        val flags = c.getInt(idxFlags)
                        writable = (flags and DocumentsContract.Document.FLAG_SUPPORTS_WRITE) != 0
                    }
                }
            }
        } catch (_: Throwable) {
        }
        return name to writable
    }

    private fun sanitizeSegment(raw: String): String {
        val cleaned = raw.replace(Regex("[/\\\\:*?\"<>|\\x00-\\x1f]"), "_").trim().trim('.')
        return if (cleaned.isEmpty()) "file" else cleaned.take(120)
    }

    private fun copyUriToStaging(
        uri: Uri,
        stagingRoot: File,
        relPath: String,
        runningBytes: LongArray,
    ): JSObject? {
        if (runningBytes[0] >= MAX_TOTAL_BYTES) return null
        val target = File(stagingRoot, relPath)
        val canonRoot = stagingRoot.canonicalFile
        target.parentFile?.mkdirs()
        if (!target.canonicalPath.startsWith(canonRoot.path + File.separator)) return null
        val mime = activity.contentResolver.getType(uri) ?: "application/octet-stream"
        val (displayName, writable) = queryDisplayNameAndWritable(uri)

        var copied = 0L
        try {
            activity.contentResolver.openInputStream(uri)?.use { input ->
                FileOutputStream(target).use { out ->
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        copied += n
                        if (copied > MAX_FILE_BYTES || runningBytes[0] + copied > MAX_TOTAL_BYTES) {
                            out.close()
                            target.delete()
                            return null
                        }
                        out.write(buf, 0, n)
                    }
                    out.fd.sync()
                }
            } ?: return null
        } catch (_: Throwable) {
            try { target.delete() } catch (_: Throwable) {}
            return null
        }
        runningBytes[0] += copied
        return JSObject().apply {
            put("name", displayName)
            put("relPath", relPath.replace('\\', '/'))
            put("mimeType", mime)
            put("bytes", copied)
            put("writable", writable)
        }
    }

    @Command
    fun safPickDocuments(invoke: Invoke) {
        val main = activity as? MainActivity
        if (main == null) {
            invoke.reject("SAF unavailable outside MainActivity")
            return
        }
        main.launchSafDocuments { uris ->
            Thread {
                val stagingId = UUID.randomUUID().toString()
                val stagingRoot = File(activity.filesDir, "saf_staging/$stagingId").apply { mkdirs() }
                val filesArr = org.json.JSONArray()
                val total = longArrayOf(0L)
                var truncated = false
                for ((idx, uri) in uris.withIndex()) {
                    if (idx >= MAX_FILES) {
                        truncated = true
                        break
                    }
                    val (name, _) = queryDisplayNameAndWritable(uri)
                    val entry = copyUriToStaging(uri, stagingRoot, "${idx}_$name", total)
                    if (entry != null) {
                        filesArr.put(entry)
                    } else {
                        truncated = true
                    }
                }
                invoke.resolve(JSObject().apply {
                    put("stagingId", stagingId)
                    put("files", filesArr)
                    put("totalBytes", total[0])
                    put("truncated", truncated)
                })
            }.start()
        }
    }

    private fun walkTreeUri(
        treeUri: Uri,
        parentDocId: String,
        prefix: String,
        depth: Int,
        stagingRoot: File,
        out: org.json.JSONArray,
        count: IntArray,
        total: LongArray,
    ): Boolean {
        if (depth > MAX_DEPTH || count[0] >= MAX_FILES || total[0] >= MAX_TOTAL_BYTES) return true
        val childrenUri = DocumentsContract.buildChildDocumentsUriUsingTree(treeUri, parentDocId)
        var truncated = false
        try {
            activity.contentResolver.query(
                childrenUri,
                arrayOf(
                    DocumentsContract.Document.COLUMN_DOCUMENT_ID,
                    DocumentsContract.Document.COLUMN_DISPLAY_NAME,
                    DocumentsContract.Document.COLUMN_MIME_TYPE,
                ),
                null,
                null,
                null,
            )?.use { c ->
                while (c.moveToNext()) {
                    if (count[0] >= MAX_FILES || total[0] >= MAX_TOTAL_BYTES) {
                        truncated = true
                        break
                    }
                    val docId = c.getString(0) ?: continue
                    val name = sanitizeSegment(c.getString(1) ?: "item")
                    val mime = c.getString(2) ?: ""
                    val rel = if (prefix.isEmpty()) name else "$prefix/$name"
                    if (mime == DocumentsContract.Document.MIME_TYPE_DIR) {
                        if (walkTreeUri(treeUri, docId, rel, depth + 1, stagingRoot, out, count, total)) {
                            truncated = true
                        }
                    } else {
                        val docUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
                        val entry = copyUriToStaging(docUri, stagingRoot, rel, total)
                        if (entry != null) {
                            out.put(entry)
                            count[0] += 1
                        } else {
                            truncated = true
                        }
                    }
                }
            }
        } catch (_: Throwable) {
            truncated = true
        }
        return truncated
    }

    @Command
    fun safPickFolder(invoke: Invoke) {
        val main = activity as? MainActivity
        if (main == null) {
            invoke.reject("SAF unavailable outside MainActivity")
            return
        }
        main.launchSafFolder { treeUri ->
            if (treeUri == null) {
                invoke.resolve(JSObject().apply {
                    put("stagingId", "")
                    put("files", org.json.JSONArray())
                    put("totalBytes", 0)
                    put("truncated", false)
                })
                return@launchSafFolder
            }
            Thread {
                val stagingId = UUID.randomUUID().toString()
                val stagingRoot = File(activity.filesDir, "saf_staging/$stagingId").apply { mkdirs() }
                val filesArr = org.json.JSONArray()
                val count = intArrayOf(0)
                val total = longArrayOf(0L)
                val rootDocId = DocumentsContract.getTreeDocumentId(treeUri)
                val truncated = walkTreeUri(treeUri, rootDocId, "", 0, stagingRoot, filesArr, count, total)
                invoke.resolve(JSObject().apply {
                    put("stagingId", stagingId)
                    put("files", filesArr)
                    put("totalBytes", total[0])
                    put("truncated", truncated)
                })
            }.start()
        }
    }

    @Command
    fun safExportText(invoke: Invoke) {
        val main = activity as? MainActivity
        if (main == null) {
            invoke.reject("SAF export unavailable outside MainActivity")
            return
        }
        val args = try {
            invoke.parseArgs(SafExportArgs::class.java)
        } catch (t: Throwable) {
            invoke.reject("Invalid export arguments: ${t.message}")
            return
        }
        main.launchSafExport(args.fileName, args.mimeType) { uri ->
            if (uri == null) {
                invoke.resolve(JSObject().apply { put("ok", false) })
                return@launchSafExport
            }
            val ok = try {
                activity.contentResolver.openOutputStream(uri, "wt")?.use { out ->
                    out.write(args.content.toByteArray(Charsets.UTF_8))
                    out.flush()
                }
                true
            } catch (_: Throwable) {
                false
            }
            invoke.resolve(JSObject().apply { put("ok", ok) })
        }
    }

    // --- NSD LAN Discovery (_zylo._tcp.) ---

    @Command
    fun lanNsdRegister(invoke: Invoke) {
        val ok = try {
            val args = invoke.parseArgs(LanRegisterArgs::class.java)
            if (args.port in 1..65535) {
                nsd?.register(args.serviceName, args.port) ?: false
            } else {
                false
            }
        } catch (_: Throwable) {
            false
        }
        invoke.resolve(JSObject().apply { put("ok", ok) })
    }

    @Command
    fun lanNsdUnregister(invoke: Invoke) {
        try { nsd?.unregister() } catch (_: Throwable) {}
        invoke.resolve(JSObject().apply { put("ok", true) })
    }

    @Command
    fun lanNsdDiscover(invoke: Invoke) {
        val ok = try { nsd?.startDiscovery() ?: false } catch (_: Throwable) { false }
        invoke.resolve(JSObject().apply { put("ok", ok) })
    }

    @Command
    fun lanNsdStopDiscover(invoke: Invoke) {
        try { nsd?.stopDiscovery() } catch (_: Throwable) {}
        invoke.resolve(JSObject().apply { put("ok", true) })
    }

    @Command
    fun probeHardware(invoke: Invoke) {
        val ctx = activity.applicationContext
        val am = try { ctx.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager } catch (_: Throwable) { null }
        val pm = try { ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager } catch (_: Throwable) { null }
        val ramBytes = try {
            if (am != null) {
                val memInfo = ActivityManager.MemoryInfo()
                am.getMemoryInfo(memInfo)
                memInfo.totalMem
            } else null
        } catch (_: Throwable) { null }

        val availStorage = try {
            StatFs(Environment.getDataDirectory().path).availableBytes
        } catch (_: Throwable) { null }

        val batteryIntent = try {
            ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        } catch (_: Throwable) { null }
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
            } else "unknown"
        } catch (_: Throwable) { "unknown" }

        val soc = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                Build.SOC_MODEL.takeIf { it.isNotBlank() && it != "unknown" } ?: Build.HARDWARE
            } else Build.HARDWARE
        } catch (_: Throwable) { "Android SoC" }

        val glesVer = try { am?.deviceConfigurationInfo?.glEsVersion } catch (_: Throwable) { null }
        val vulkan = try {
            ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_VULKAN_HARDWARE_VERSION)
        } catch (_: Throwable) { false }
        val graphicsBackend = if (glesVer != null && glesVer.startsWith("3")) "webgl2" else "canvas2d"
        val lowPower = try { pm?.isPowerSaveMode ?: false } catch (_: Throwable) { false }

        invoke.resolve(JSObject().apply {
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
        })
    }

    // --- Built-In Native LiteRT-LM 0.21.0 Local AI Runtime ---

    @Command
    fun litertStatus(invoke: Invoke) {
        val eng = litert
        if (eng == null) {
            invoke.resolve(JSObject().apply {
                put("available", false)
                put("runtime", ZyloLiteRtLmEngine.RUNTIME_ID)
                put("version", ZyloLiteRtLmEngine.RUNTIME_VERSION)
                put("loaded", false)
                put("modelPath", org.json.JSONObject.NULL)
                put("modelName", org.json.JSONObject.NULL)
                put("backend", "gpu")
                put("busy", false)
                put("modelsDir", "")
                put("freeBytes", 0L)
            })
            return
        }
        invoke.resolve(eng.getStatus())
    }

    @Command
    fun litertListModels(invoke: Invoke) {
        val eng = litert
        if (eng == null) {
            invoke.resolve(JSObject().apply {
                put("models", org.json.JSONArray())
                put("freeBytes", 0L)
                put("modelsDir", "")
            })
            return
        }
        invoke.resolve(eng.listModels())
    }

    @Command
    fun litertPickModel(invoke: Invoke) {
        val main = activity as? MainActivity
        val eng = litert
        if (main == null || eng == null) {
            invoke.reject("LiteRT-LM model picker unavailable.")
            return
        }
        main.launchSafModel { uri ->
            if (uri == null) {
                invoke.resolve(JSObject().apply { put("canceled", true) })
                return@launchSafModel
            }
            eng.importModelFromUri(uri) { result ->
                result.onSuccess { obj -> invoke.resolve(obj) }
                    .onFailure { err -> invoke.reject(err.message ?: "Model import failed.") }
            }
        }
    }

    @Command
    fun litertCancelImport(invoke: Invoke) {
        litert?.cancelImport()
        invoke.resolve(JSObject().apply { put("ok", true) })
    }

    @Command
    fun litertLoadModel(invoke: Invoke) {
        val eng = litert
        if (eng == null) {
            invoke.reject("LiteRT-LM engine unavailable.")
            return
        }
        val args = try {
            invoke.parseArgs(LiteRtLoadArgs::class.java)
        } catch (t: Throwable) {
            invoke.reject("Invalid load arguments: ${t.message}")
            return
        }
        eng.loadModel(args.modelPath, args.backend, args.maxNumTokens) { result ->
            result.onSuccess { obj -> invoke.resolve(obj) }
                .onFailure { err -> invoke.reject(err.message ?: "Failed to load model.") }
        }
    }

    @Command
    fun litertUnloadModel(invoke: Invoke) {
        val eng = litert
        if (eng == null) {
            invoke.resolve(JSObject().apply { put("ok", true) })
            return
        }
        eng.unloadModel {
            invoke.resolve(JSObject().apply { put("ok", true) })
        }
    }

    @Command
    fun litertDeleteModel(invoke: Invoke) {
        val eng = litert
        if (eng == null) {
            invoke.resolve(JSObject().apply { put("ok", false) })
            return
        }
        val args = try {
            invoke.parseArgs(LiteRtFileArgs::class.java)
        } catch (_: Throwable) {
            invoke.resolve(JSObject().apply { put("ok", false) })
            return
        }
        eng.deleteModel(args.fileName) { ok ->
            invoke.resolve(JSObject().apply { put("ok", ok) })
        }
    }

    @Command
    fun litertGenerateStream(invoke: Invoke) {
        val eng = litert
        if (eng == null) {
            invoke.reject("LiteRT-LM engine unavailable.")
            return
        }
        val args = try {
            invoke.parseArgs(LiteRtGenerateArgs::class.java)
        } catch (t: Throwable) {
            invoke.reject("Invalid generate arguments: ${t.message}")
            return
        }
        val sid = args.streamId.ifBlank { "litert_${UUID.randomUUID().toString().replace("-", "")}" }
        eng.generateStream(
            streamId = sid,
            systemPrompt = args.systemPrompt,
            userPrompt = args.userPrompt,
            temperature = args.temperature,
            topK = args.topK,
            seed = args.seed,
            maxOutputTokens = args.maxOutputTokens,
            enableThinking = args.enableThinking,
        ) { result ->
            result.onSuccess { id -> invoke.resolve(JSObject().apply { put("streamId", id) }) }
                .onFailure { err -> invoke.reject(err.message ?: "LiteRT-LM generation failed.") }
        }
    }

    @Command
    fun litertCancelStream(invoke: Invoke) {
        val eng = litert
        val args = try {
            invoke.parseArgs(LiteRtStreamIdArgs::class.java)
        } catch (_: Throwable) {
            invoke.resolve(JSObject().apply { put("ok", false) })
            return
        }
        val ok = eng?.cancelStream(args.streamId) ?: false
        invoke.resolve(JSObject().apply { put("ok", ok) })
    }
}
