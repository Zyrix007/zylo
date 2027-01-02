package dev.zylo.eye

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Hardware-backed AndroidKeyStore AES-256-GCM secret vault.
 * Prefers StrongBox on API 28+ and falls back cleanly to standard TEE AndroidKeyStore.
 * Never logs secrets or returns plaintext keys to JavaScript.
 */
class ZyloKeystore(private val context: Context) {
    private val keyAlias = "zylo_eye_master_key_v1"
    private val prefs by lazy {
        try {
            context.getSharedPreferences("zylo_vault_v1", Context.MODE_PRIVATE)
        } catch (_: Throwable) {
            null
        }
    }

    private fun getOrCreateKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        val existing = ks.getKey(keyAlias, null) as? SecretKey
        if (existing != null) return existing

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
                return generateKey(strongBox = true)
            } catch (_: Throwable) {
                // Fall back to standard hardware TEE AndroidKeyStore (handles StrongBox quirks on OEM ROMs).
            }
        }
        return generateKey(strongBox = false)
    }

    private fun generateKey(strongBox: Boolean): SecretKey {
        val specBuilder = KeyGenParameterSpec.Builder(
            keyAlias,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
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

    fun set(key: String, secret: String): Boolean {
        val clean = key.trim()
        if (clean.isEmpty() || secret.isEmpty()) return false
        val store = prefs ?: return false
        return try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey())
            val iv = cipher.iv
            val ct = cipher.doFinal(secret.toByteArray(Charsets.UTF_8))
            val packed = ByteArray(1 + iv.size + ct.size)
            packed[0] = iv.size.toByte()
            System.arraycopy(iv, 0, packed, 1, iv.size)
            System.arraycopy(ct, 0, packed, 1 + iv.size, ct.size)
            val b64 = Base64.encodeToString(packed, Base64.NO_WRAP)
            store.edit().putString(clean, b64).apply()
            true
        } catch (_: Throwable) {
            false
        }
    }

    fun has(key: String): Boolean {
        val clean = key.trim()
        if (clean.isEmpty()) return false
        return try {
            prefs?.contains(clean) ?: false
        } catch (_: Throwable) {
            false
        }
    }

    fun delete(key: String) {
        val clean = key.trim()
        if (clean.isEmpty()) return
        try {
            prefs?.edit()?.remove(clean)?.apply()
        } catch (_: Throwable) {
        }
    }

    fun get(key: String): String? {
        val clean = key.trim()
        if (clean.isEmpty()) return null
        val b64 = try {
            prefs?.getString(clean, null)
        } catch (_: Throwable) {
            null
        } ?: return null
        return try {
            val packed = Base64.decode(b64, Base64.NO_WRAP)
            if (packed.size < 14) return null
            val ivLen = packed[0].toInt() and 0xff
            if (ivLen <= 0 || 1 + ivLen >= packed.size) return null
            val iv = packed.copyOfRange(1, 1 + ivLen)
            val ct = packed.copyOfRange(1 + ivLen, packed.size)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKey(), GCMParameterSpec(128, iv))
            String(cipher.doFinal(ct), Charsets.UTF_8)
        } catch (_: Throwable) {
            null
        }
    }
}
