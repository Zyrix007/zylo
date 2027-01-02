package dev.zylo.eye

import android.content.Context
import android.os.Build
import android.security.keystore.KeyInfo
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec

/**
 * Hardware-backed AndroidKeyStore AES-256-GCM secret vault.
 *
 * Encrypts a dedicated local vault file in `context.filesDir` using atomic temp + fsync + rename.
 * Zero deprecated `androidx.security:security-crypto` / `EncryptedSharedPreferences`.
 * Prefers StrongBox on API 28+ and falls back cleanly to standard TEE AndroidKeyStore.
 * Never logs secrets or returns plaintext keys to JavaScript.
 */
class ZyloKeystore(private val context: Context) {
    private val keyAlias = "zylo_eye_master_key_v2"
    private val vaultFile: File get() = File(context.filesDir, "zylo_vault_v2.bin")
    private val lock = Any()
    @Volatile var isStrongBoxBacked: Boolean = false
        private set
    @Volatile var securityLevel: String = "unknown"
        private set

    private fun inspectKeyLevel(key: SecretKey) {
        try {
            val factory = SecretKeyFactory.getInstance(key.algorithm, "AndroidKeyStore")
            val info = factory.getKeySpec(key, KeyInfo::class.java) as KeyInfo
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                when (info.securityLevel) {
                    KeyProperties.SECURITY_LEVEL_STRONGBOX -> {
                        isStrongBoxBacked = true
                        securityLevel = "strongbox"
                    }
                    KeyProperties.SECURITY_LEVEL_TRUSTED_ENVIRONMENT,
                    KeyProperties.SECURITY_LEVEL_UNKNOWN_SECURE -> {
                        isStrongBoxBacked = false
                        securityLevel = "tee"
                    }
                    else -> {
                        isStrongBoxBacked = false
                        securityLevel = "software"
                    }
                }
            } else {
                @Suppress("DEPRECATION")
                val hw = info.isInsideSecureHardware
                securityLevel = if (hw) "tee" else "software"
                isStrongBoxBacked = false
            }
        } catch (_: Throwable) {
            securityLevel = "unknown"
        }
    }

    fun probeSecurityLevel(): String {
        synchronized(lock) {
            try {
                inspectKeyLevel(getOrCreateKey())
            } catch (_: Throwable) {
            }
            return securityLevel
        }
    }

    private fun getOrCreateKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = ks.getKey(keyAlias, null) as? SecretKey
        if (existing != null) {
            if (securityLevel == "unknown") inspectKeyLevel(existing)
            return existing
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                val key = generateKey(strongBox = true)
                isStrongBoxBacked = true
                securityLevel = "strongbox"
                return key
            } catch (_: Throwable) {
                // Fall back to standard hardware TEE AndroidKeyStore.
            }
        }
        val key = generateKey(strongBox = false)
        inspectKeyLevel(key)
        return key
    }

    private fun generateKey(strongBox: Boolean): SecretKey {
        val specBuilder = KeyGenParameterSpec.Builder(
            keyAlias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)

        if (strongBox && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            specBuilder.setIsStrongBoxBacked(true)
        }

        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(specBuilder.build())
        return gen.generateKey()
    }

    private fun readMapLocked(): JSONObject {
        val f = vaultFile
        if (!f.exists() || f.length() < 14L) return JSONObject()
        return try {
            val packed = f.readBytes()
            val ivLen = packed[0].toInt() and 0xff
            if (ivLen <= 0 || 1 + ivLen >= packed.size) return JSONObject()
            val iv = packed.copyOfRange(1, 1 + ivLen)
            val ct = packed.copyOfRange(1 + ivLen, packed.size)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
            val json = String(cipher.doFinal(ct), Charsets.UTF_8)
            JSONObject(json)
        } catch (_: Throwable) {
            JSONObject()
        }
    }

    private fun writeMapLocked(map: JSONObject): Boolean {
        val target = vaultFile
        val tmp = File(context.filesDir, ".zylo_vault_v2.tmp-${UUID.randomUUID()}")
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
            val iv = cipher.iv
            val pt = map.toString().toByteArray(Charsets.UTF_8)
            val ct = cipher.doFinal(pt)
            val packed = ByteArray(1 + iv.size + ct.size)
            packed[0] = iv.size.toByte()
            System.arraycopy(iv, 0, packed, 1, iv.size)
            System.arraycopy(ct, 0, packed, 1 + iv.size, ct.size)
            FileOutputStream(tmp).use { out ->
                out.write(packed)
                out.fd.sync()
            }
            if (!tmp.renameTo(target)) {
                tmp.copyTo(target, overwrite = true)
                tmp.delete()
            }
            true
        } catch (_: Throwable) {
            try { tmp.delete() } catch (_: Throwable) {}
            false
        }
    }

    fun set(key: String, secret: String): Boolean {
        val clean = key.trim()
        if (clean.isEmpty() || secret.isEmpty()) return false
        synchronized(lock) {
            val map = readMapLocked()
            map.put(clean, secret)
            return writeMapLocked(map)
        }
    }

    fun has(key: String): Boolean {
        val clean = key.trim()
        if (clean.isEmpty()) return false
        synchronized(lock) {
            return readMapLocked().has(clean)
        }
    }

    fun delete(key: String) {
        val clean = key.trim()
        if (clean.isEmpty()) return
        synchronized(lock) {
            val map = readMapLocked()
            if (map.has(clean)) {
                map.remove(clean)
                writeMapLocked(map)
            }
        }
    }

    fun get(key: String): String? {
        val clean = key.trim()
        if (clean.isEmpty()) return null
        synchronized(lock) {
            val map = readMapLocked()
            if (!map.has(clean)) return null
            return map.optString(clean, null)?.takeIf { it.isNotEmpty() }
        }
    }
}
