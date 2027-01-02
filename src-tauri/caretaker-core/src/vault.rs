//! Desktop/memory AES-256-GCM encrypted vault fallback.
//! Android uses `AndroidKeyStore` AES-256-GCM (StrongBox preferred) directly in Kotlin.
//! NEVER uses hardcoded keys and NEVER exposes raw secret getter commands to JS.

use aes_gcm::{
    aead::{Aead, AeadCore, KeyInit, OsRng},
    Aes256Gcm, Key, Nonce,
};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

const NONCE_LEN: usize = 12;

#[derive(Clone)]
pub struct MemoryEncryptedVault {
    key: [u8; 32],
    entries: Arc<Mutex<HashMap<String, Vec<u8>>>>,
}

impl Default for MemoryEncryptedVault {
    fn default() -> Self {
        Self::new()
    }
}

impl MemoryEncryptedVault {
    pub fn new() -> Self {
        let key_bytes = Aes256Gcm::generate_key(&mut OsRng);
        let mut key = [0u8; 32];
        key.copy_from_slice(&key_bytes);
        Self {
            key,
            entries: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn set(&self, name: &str, secret: &str) -> Result<bool, String> {
        let clean = name.trim();
        if clean.is_empty() || secret.is_empty() {
            return Ok(false);
        }
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&self.key));
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let ct = cipher
            .encrypt(&nonce, secret.as_bytes())
            .map_err(|e| format!("VAULT_ENCRYPT_FAILED: {e}"))?;
        let mut blob = Vec::with_capacity(NONCE_LEN + ct.len());
        blob.extend_from_slice(&nonce);
        blob.extend_from_slice(&ct);
        self.entries
            .lock()
            .map_err(|_| "VAULT_LOCK_POISONED".to_string())?
            .insert(clean.to_string(), blob);
        Ok(true)
    }

    pub fn has(&self, name: &str) -> bool {
        let clean = name.trim();
        if clean.is_empty() {
            return false;
        }
        self.entries
            .lock()
            .map(|m| m.contains_key(clean))
            .unwrap_or(false)
    }

    pub fn delete(&self, name: &str) -> Result<(), String> {
        let clean = name.trim();
        if clean.is_empty() {
            return Ok(());
        }
        self.entries
            .lock()
            .map_err(|_| "VAULT_LOCK_POISONED".to_string())?
            .remove(clean);
        Ok(())
    }

    /// Strictly internal Rust-only decryption for injecting `Authorization: Bearer ...`
    /// headers in `http_sse`. Never registered in Tauri `generate_handler!`.
    pub fn get_internal(&self, name: &str) -> Result<Option<String>, String> {
        let clean = name.trim();
        if clean.is_empty() {
            return Ok(None);
        }
        let blob_opt = self
            .entries
            .lock()
            .map_err(|_| "VAULT_LOCK_POISONED".to_string())?
            .get(clean)
            .cloned();
        let Some(blob) = blob_opt else {
            return Ok(None);
        };
        if blob.len() <= NONCE_LEN {
            return Err("VAULT_CORRUPT_ENTRY".into());
        }
        let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&self.key));
        let nonce = Nonce::from_slice(&blob[..NONCE_LEN]);
        let pt = cipher
            .decrypt(nonce, &blob[NONCE_LEN..])
            .map_err(|e| format!("VAULT_DECRYPT_FAILED: {e}"))?;
        let s = String::from_utf8(pt).map_err(|e| format!("VAULT_UTF8_FAILED: {e}"))?;
        Ok(Some(s))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypts_with_random_key_and_roundtrips_internally() {
        let v = MemoryEncryptedVault::new();
        assert!(!v.has("openai"));
        assert!(v.set("openai", "sk-test-secret-123").unwrap());
        assert!(v.has("openai"));
        assert_eq!(v.get_internal("openai").unwrap().as_deref(), Some("sk-test-secret-123"));
        let stored = v.entries.lock().unwrap().get("openai").unwrap().clone();
        assert!(!stored.windows(b"sk-test".len()).any(|w| w == b"sk-test"));
        v.delete("openai").unwrap();
        assert!(!v.has("openai"));
        assert_eq!(v.get_internal("openai").unwrap(), None);
    }
}
