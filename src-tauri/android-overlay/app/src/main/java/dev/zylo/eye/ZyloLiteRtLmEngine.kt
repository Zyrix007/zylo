package dev.zylo.eye

import android.content.Context
import android.net.Uri
import android.os.Environment
import android.os.StatFs
import android.provider.OpenableColumns
import app.tauri.plugin.JSObject
import com.google.ai.edge.litertlm.Backend
import com.google.ai.edge.litertlm.Content
import com.google.ai.edge.litertlm.Contents
import com.google.ai.edge.litertlm.Conversation
import com.google.ai.edge.litertlm.ConversationConfig
import com.google.ai.edge.litertlm.Engine
import com.google.ai.edge.litertlm.EngineConfig
import com.google.ai.edge.litertlm.LogSeverity
import com.google.ai.edge.litertlm.Message
import com.google.ai.edge.litertlm.MessageCallback
import com.google.ai.edge.litertlm.SamplerConfig
import com.google.ai.edge.litertlm.ThinkingConfig
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong

/**
 * Built-in Apache-2.0 Google LiteRT-LM Android runtime manager (`litertlm-android:0.21.0`).
 *
 * Enforces official LiteRT-LM lifecycle mandates:
 * - Single-thread executor owns Engine and Conversation creation, streaming, cancellation, and close.
 * - Close-once guard: never closes twice, and never closes an Engine whose initialize() threw.
 * - Zero bundled model weights: models live strictly inside app-private `filesDir/models/`
 *   (imported via Android SAF streaming copy with zero 16 MB cap, or downloaded via HTTPS).
 * - Emits `zylo://sse-chunk` frames so the existing JS StreamingThinkStripper, Abort, FGS notice,
 *   and Markdown Stage renderer work identically for local on-device inference.
 */
class ZyloLiteRtLmEngine(
    private val context: Context,
    private val emitEvent: (String, JSObject) -> Unit,
) {
    companion object {
        const val RUNTIME_ID = "litertlm-android"
        const val RUNTIME_VERSION = "0.21.0"
        private const val COPY_BUFFER_BYTES = 4 * 1024 * 1024 // 4 MB streaming copy chunks
        private const val MIN_FREE_RESERVE_BYTES = 128L * 1024L * 1024L

        @Volatile
        private var logConfigured = false
    }

    private val executor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "zylo-litertlm").apply { isDaemon = true }
    }

    private val modelsDir: File
        get() = File(context.filesDir, "models").apply { mkdirs() }

    private val cacheDirPath: String
        get() = File(context.cacheDir, "litertlm_cache").apply { mkdirs() }.absolutePath

    @Volatile
    private var activeEngine: Engine? = null

    @Volatile
    private var activeConversation: Conversation? = null

    @Volatile
    private var activeModelPath: String? = null

    @Volatile
    private var activeBackend: String = "gpu"

    @Volatile
    private var activeStreamId: String? = null

    private val busy = AtomicBoolean(false)
    private val importCanceled = AtomicBoolean(false)
    private val streamSeq = AtomicLong(0L)

    init {
        if (!logConfigured) {
            logConfigured = true
            try {
                Engine.setNativeMinLogSeverity(LogSeverity.ERROR)
            } catch (_: Throwable) {
            }
        }
    }

    private fun sanitizeFileName(raw: String): String {
        val base = raw.substringAfterLast('/').substringAfterLast('\\')
            .replace(Regex("[^A-Za-z0-9._-]"), "_")
            .trim('.', ' ')
        return if (base.isEmpty()) "model.litertlm" else base.take(160)
    }

    private fun isSupportedModelName(name: String): Boolean {
        val lower = name.lowercase()
        return lower.endsWith(".litertlm") || lower.endsWith(".task")
    }

    private fun resolveFreeBytes(): Long {
        return try {
            StatFs(context.filesDir.absolutePath).availableBytes
        } catch (_: Throwable) {
            try {
                StatFs(Environment.getDataDirectory().path).availableBytes
            } catch (_: Throwable) {
                0L
            }
        }
    }

    private fun queryUriMeta(uri: Uri): Pair<String, Long> {
        var name = "model.litertlm"
        var size = -1L
        try {
            context.contentResolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
                null,
                null,
                null,
            )?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idxName = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idxName >= 0) {
                        val n = cursor.getString(idxName)
                        if (!n.isNullOrBlank()) name = sanitizeFileName(n)
                    }
                    val idxSize = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (idxSize >= 0 && !cursor.isNull(idxSize)) {
                        size = cursor.getLong(idxSize)
                    }
                }
            }
        } catch (_: Throwable) {
        }
        return name to size
    }

    fun getStatus(): JSObject {
        val path = activeModelPath
        return JSObject().apply {
            put("available", true)
            put("runtime", RUNTIME_ID)
            put("version", RUNTIME_VERSION)
            put("loaded", activeEngine != null && path != null)
            put("modelPath", path ?: JSONObject.NULL)
            put("modelName", path?.let { File(it).name } ?: JSONObject.NULL)
            put("backend", activeBackend)
            put("busy", busy.get())
            put("modelsDir", modelsDir.absolutePath)
            put("freeBytes", resolveFreeBytes())
        }
    }

    fun listModels(): JSObject {
        val arr = JSONArray()
        val files = modelsDir.listFiles()?.sortedBy { it.name.lowercase() } ?: emptyList()
        for (f in files) {
            if (!f.isFile || !isSupportedModelName(f.name)) continue
            arr.put(
                JSONObject().apply {
                    put("fileName", f.name)
                    put("path", f.absolutePath)
                    put("sizeBytes", f.length())
                    put("active", f.absolutePath == activeModelPath && activeEngine != null)
                },
            )
        }
        return JSObject().apply {
            put("models", arr)
            put("freeBytes", resolveFreeBytes())
            put("modelsDir", modelsDir.absolutePath)
        }
    }

    fun cancelImport() {
        importCanceled.set(true)
    }

    /**
     * Streams a `.litertlm` or `.task` file from an Android SAF `content://` URI into
     * `filesDir/models/` with zero artificial size cap and live `zylo://litert-progress` events.
     */
    fun importModelFromUri(uri: Uri, onComplete: (Result<JSObject>) -> Unit) {
        importCanceled.set(false)
        Thread({
            try {
                val (rawName, declaredBytes) = queryUriMeta(uri)
                val safeName = if (isSupportedModelName(rawName)) {
                    rawName
                } else {
                    throw IllegalArgumentException(
                        "Unsupported file \"$rawName\". Choose a .litertlm or .task model file.",
                    )
                }
                val freeBytes = resolveFreeBytes()
                if (declaredBytes > 0L && freeBytes > 0L && declaredBytes + MIN_FREE_RESERVE_BYTES > freeBytes) {
                    val needMb = (declaredBytes / (1024L * 1024L))
                    val freeMb = (freeBytes / (1024L * 1024L))
                    throw IllegalStateException(
                        "Not enough storage: model needs ~${needMb} MB, ${freeMb} MB free.",
                    )
                }

                val partFile = File(modelsDir, "$safeName.part")
                val finalFile = File(modelsDir, safeName)
                if (partFile.exists()) partFile.delete()

                var copied = 0L
                var lastEmitMs = 0L

                val emitProg = { stage: String, msg: String? ->
                    emitEvent(
                        "zylo://litert-progress",
                        JSObject().apply {
                            put("fileName", safeName)
                            put("copiedBytes", copied)
                            put("totalBytes", if (declaredBytes > 0L) declaredBytes else copied)
                            put("stage", stage)
                            if (msg != null) put("message", msg)
                        },
                    )
                }

                emitProg("copying", "Importing $safeName…")
                context.contentResolver.openInputStream(uri)?.use { input ->
                    FileOutputStream(partFile).use { output ->
                        val buf = ByteArray(COPY_BUFFER_BYTES)
                        while (true) {
                            if (importCanceled.get()) {
                                output.close()
                                partFile.delete()
                                emitProg("canceled", "Import canceled.")
                                onComplete(Result.failure(InterruptedException("Import canceled.")))
                                return@Thread
                            }
                            val n = input.read(buf)
                            if (n <= 0) break
                            output.write(buf, 0, n)
                            copied += n
                            val now = System.currentTimeMillis()
                            if (now - lastEmitMs >= 160L) {
                                lastEmitMs = now
                                emitProg("copying", null)
                            }
                        }
                        output.fd.sync()
                    }
                } ?: throw IllegalStateException("Unable to open selected model URI.")

                if (copied <= 0L) {
                    partFile.delete()
                    throw IllegalStateException("Selected file is empty.")
                }

                if (finalFile.exists()) finalFile.delete()
                if (!partFile.renameTo(finalFile)) {
                    partFile.copyTo(finalFile, overwrite = true)
                    partFile.delete()
                }

                emitProg("ready", "Imported $safeName.")
                onComplete(
                    Result.success(
                        JSObject().apply {
                            put("fileName", safeName)
                            put("path", finalFile.absolutePath)
                            put("sizeBytes", copied)
                        },
                    ),
                )
            } catch (t: Throwable) {
                emitEvent(
                    "zylo://litert-progress",
                    JSObject().apply {
                        put("fileName", "")
                        put("copiedBytes", 0L)
                        put("totalBytes", 0L)
                        put("stage", "error")
                        put("message", t.message ?: "Model import failed.")
                    },
                )
                onComplete(Result.failure(t))
            }
        }, "zylo-litertlm-import").start()
    }

    fun deleteModel(fileName: String, onComplete: (Boolean) -> Unit) {
        executor.execute {
            val safe = sanitizeFileName(fileName)
            if (safe != fileName || !isSupportedModelName(safe)) {
                onComplete(false)
                return@execute
            }
            val target = File(modelsDir, safe)
            if (!target.canonicalPath.startsWith(modelsDir.canonicalPath + File.separator)) {
                onComplete(false)
                return@execute
            }
            if (activeModelPath == target.absolutePath) {
                closeActiveLocked()
            }
            val deleted = if (target.exists()) target.delete() else false
            onComplete(deleted)
        }
    }

    private fun closeConversationLocked() {
        val conv = activeConversation
        activeConversation = null
        if (conv != null) {
            try {
                conv.close()
            } catch (_: Throwable) {
            }
        }
    }

    private fun closeActiveLocked() {
        closeConversationLocked()
        val eng = activeEngine
        activeEngine = null
        activeModelPath = null
        if (eng != null) {
            try {
                eng.close()
            } catch (_: Throwable) {
            }
        }
    }

    fun loadModel(
        modelPath: String,
        preferredBackend: String,
        maxNumTokens: Int,
        onComplete: (Result<JSObject>) -> Unit,
    ) {
        executor.execute {
            val started = System.currentTimeMillis()
            try {
                val file = File(modelPath.trim())
                if (!file.exists() || !file.isFile) {
                    throw IllegalArgumentException("Model file not found on device.")
                }
                if (!isSupportedModelName(file.name)) {
                    throw IllegalArgumentException("Only .litertlm and .task model files are supported.")
                }
                // Guard against loading an already-open identical model on the same backend
                val wantGpu = preferredBackend.lowercase() != "cpu"
                val wantedBackendName = if (wantGpu) "gpu" else "cpu"
                if (activeEngine != null && activeModelPath == file.absolutePath && activeBackend == wantedBackendName) {
                    onComplete(
                        Result.success(
                            getStatus().apply {
                                put("loadMs", 0L)
                                put("fallbackUsed", false)
                            },
                        ),
                    )
                    return@execute
                }

                closeActiveLocked()

                val tokens = maxNumTokens.coerceIn(512, 8192)
                var chosenBackend = wantedBackendName
                var fallbackUsed = false
                var initializedEngine: Engine? = null

                val tryInit = { backend: Backend ->
                    val cfg = EngineConfig(
                        modelPath = file.absolutePath,
                        backend = backend,
                        cacheDir = cacheDirPath,
                        maxNumTokens = tokens,
                    )
                    val eng = Engine(cfg)
                    // IMPORTANT: do NOT call eng.close() if initialize() throws (throws IllegalStateException).
                    eng.initialize()
                    eng
                }

                if (wantGpu) {
                    try {
                        initializedEngine = tryInit(Backend.GPU())
                        chosenBackend = "gpu"
                    } catch (_: Throwable) {
                        initializedEngine = tryInit(Backend.CPU())
                        chosenBackend = "cpu"
                        fallbackUsed = true
                    }
                } else {
                    initializedEngine = tryInit(Backend.CPU())
                    chosenBackend = "cpu"
                }

                activeEngine = initializedEngine
                activeModelPath = file.absolutePath
                activeBackend = chosenBackend

                val loadMs = System.currentTimeMillis() - started
                onComplete(
                    Result.success(
                        getStatus().apply {
                            put("loadMs", loadMs)
                            put("fallbackUsed", fallbackUsed)
                        },
                    ),
                )
            } catch (t: Throwable) {
                activeEngine = null
                activeModelPath = null
                onComplete(Result.failure(t))
            }
        }
    }

    fun unloadModel(onComplete: () -> Unit) {
        executor.execute {
            closeActiveLocked()
            onComplete()
        }
    }

    private fun emitSseChunk(streamId: String, kind: String, data: String) {
        val seq = streamSeq.incrementAndGet()
        emitEvent(
            "zylo://sse-chunk",
            JSObject().apply {
                put("streamId", streamId)
                put("seq", seq)
                put("kind", kind)
                put("data", data)
            },
        )
    }

    private fun extractMessageDelta(message: Message): Pair<String, String> {
        val thought = message.channels["thought"] ?: ""
        val sb = StringBuilder()
        try {
            for (c in message.contents.contents) {
                if (c is Content.Text) {
                    sb.append(c.text)
                }
            }
        } catch (_: Throwable) {
        }
        val text = if (sb.isNotEmpty()) {
            sb.toString()
        } else {
            val raw = message.toString()
            if (raw.startsWith("Message(")) "" else raw
        }
        return text to thought
    }

    fun generateStream(
        streamId: String,
        systemPrompt: String,
        userPrompt: String,
        temperature: Double,
        topK: Int,
        seed: Int,
        maxOutputTokens: Int,
        enableThinking: Boolean,
        onStarted: (Result<String>) -> Unit,
    ) {
        executor.execute {
            val eng = activeEngine
            if (eng == null) {
                onStarted(Result.failure(IllegalStateException("No LiteRT-LM model loaded.")))
                return@execute
            }
            if (busy.get()) {
                try {
                    activeConversation?.cancelProcess()
                } catch (_: Throwable) {
                }
            }
            busy.set(true)
            activeStreamId = streamId
            streamSeq.set(0L)
            closeConversationLocked()

            try {
                val sysContents = if (systemPrompt.isNotBlank()) Contents.of(systemPrompt) else null
                val convCfg = ConversationConfig(
                    systemInstruction = sysContents,
                    samplerConfig = SamplerConfig(
                        topK = topK.coerceAtLeast(2),
                        topP = 0.95,
                        temperature = temperature.coerceIn(0.0, 2.0),
                        seed = seed.coerceAtLeast(0),
                    ),
                    maxOutputToken = maxOutputTokens.coerceIn(64, 4096),
                    thinkingConfig = ThinkingConfig(
                        enableThinking = enableThinking,
                        thinkingTokenBudget = if (enableThinking) 1024 else 0,
                    ),
                )
                val conv = eng.createConversation(convCfg)
                activeConversation = conv
                onStarted(Result.success(streamId))

                val callback = object : MessageCallback {
                    override fun onMessage(message: Message) {
                        if (activeStreamId != streamId) return
                        val (textDelta, thoughtDelta) = extractMessageDelta(message)
                        if (thoughtDelta.isNotEmpty()) {
                            val frame = JSONObject().apply {
                                put(
                                    "choices",
                                    JSONArray().put(
                                        JSONObject().put(
                                            "delta",
                                            JSONObject().put("reasoning_content", thoughtDelta),
                                        ),
                                    ),
                                )
                            }
                            emitSseChunk(streamId, "data", frame.toString())
                        }
                        if (textDelta.isNotEmpty()) {
                            val frame = JSONObject().apply {
                                put(
                                    "choices",
                                    JSONArray().put(
                                        JSONObject().put(
                                            "delta",
                                            JSONObject().put("content", textDelta),
                                        ),
                                    ),
                                )
                            }
                            emitSseChunk(streamId, "data", frame.toString())
                        }
                    }

                    override fun onDone() {
                        if (activeStreamId == streamId) {
                            emitSseChunk(streamId, "data", "[DONE]")
                            emitSseChunk(streamId, "done", "")
                            activeStreamId = null
                            busy.set(false)
                        }
                    }

                    override fun onError(throwable: Throwable) {
                        if (activeStreamId == streamId) {
                            val isCancel = throwable is java.util.concurrent.CancellationException
                            emitSseChunk(
                                streamId,
                                if (isCancel) "aborted" else "error",
                                throwable.message ?: if (isCancel) "Canceled." else "LiteRT-LM generation error.",
                            )
                            activeStreamId = null
                            busy.set(false)
                        }
                    }
                }

                conv.sendMessageAsync(userPrompt, callback)
            } catch (t: Throwable) {
                activeStreamId = null
                busy.set(false)
                closeConversationLocked()
                onStarted(Result.failure(t))
            }
        }
    }

    fun cancelStream(streamId: String): Boolean {
        if (streamId.isNotEmpty() && activeStreamId != null && activeStreamId != streamId) {
            return false
        }
        val target = activeStreamId
        activeStreamId = null
        busy.set(false)
        executor.execute {
            try {
                activeConversation?.cancelProcess()
            } catch (_: Throwable) {
            }
            closeConversationLocked()
            if (target != null) {
                emitSseChunk(target, "aborted", "Stopped by user.")
            }
        }
        return target != null
    }

    fun shutdown() {
        importCanceled.set(true)
        activeStreamId = null
        busy.set(false)
        try {
            executor.execute { closeActiveLocked() }
            executor.shutdown()
        } catch (_: Throwable) {
        }
    }
}
