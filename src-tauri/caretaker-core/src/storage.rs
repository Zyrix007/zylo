//! Atomic storage, CoW checkpoint saves, symlink/traversal guards, T1 `.zylo_lock`,
//! and bridge-side indexing leak guard. Zero narrative or canon semantics.

use crate::types::{CheckpointMeta, LeakGuardVerdict, StoreLockStatus};
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::io::AsyncWriteExt;
use uuid::Uuid;

const LOCK_FILENAME: &str = ".zylo_lock";
const MAX_KEY_BYTES: usize = 160;
const MAX_VALUE_BYTES: usize = 16 * 1024 * 1024; // 16 MiB cap per record

/// Validates a logical storage or checkpoint key (single relative path segment or
/// forward-slash nested segments) and rejects traversal, absolute paths, NULs, and backslashes.
pub fn validate_safe_key(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("INVALID_KEY: key must not be empty".into());
    }
    if trimmed.len() > MAX_KEY_BYTES {
        return Err("INVALID_KEY: key exceeds max length".into());
    }
    if trimmed.contains('\0') || trimmed.contains('\\') || trimmed.starts_with('/') {
        return Err("INVALID_KEY: absolute path or forbidden character".into());
    }
    let rel = Path::new(trimmed);
    let mut clean = PathBuf::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(seg) => {
                let s = seg
                    .to_str()
                    .ok_or_else(|| "INVALID_KEY: non-UTF8 segment".to_string())?;
                if s.is_empty()
                    || s == "."
                    || s == ".."
                    || s.chars().any(|c| c.is_control() || matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|'))
                {
                    return Err("INVALID_KEY: invalid path segment".into());
                }
                clean.push(s);
            }
            _ => return Err("INVALID_KEY: traversal or prefix component rejected".into()),
        }
    }
    if clean.as_os_str().is_empty() {
        return Err("INVALID_KEY: empty normalized key".into());
    }
    Ok(clean)
}

/// Rejects symlinks at any component beneath `base` (including `base` itself if symlinked)
/// and ensures the final path remains strictly contained within `base`.
pub fn resolve_contained_path(base: &Path, key: &str) -> Result<PathBuf, String> {
    let rel = validate_safe_key(key)?;
    if let Ok(meta) = std::fs::symlink_metadata(base) {
        if meta.file_type().is_symlink() {
            return Err("SYMLINK_REJECTED: storage root is a symlink".into());
        }
    }
    let mut current = base.to_path_buf();
    for comp in rel.components() {
        current.push(comp);
        if let Ok(meta) = std::fs::symlink_metadata(&current) {
            if meta.file_type().is_symlink() {
                return Err("SYMLINK_REJECTED: symlink component detected".into());
            }
        }
    }
    if base.exists() {
        let canon_base = base
            .canonicalize()
            .map_err(|e| format!("STORAGE_ROOT_ERROR: {e}"))?;
        if let Some(parent) = current.parent() {
            if parent.exists() {
                let canon_parent = parent
                    .canonicalize()
                    .map_err(|e| format!("STORAGE_PARENT_ERROR: {e}"))?;
                if !canon_parent.starts_with(&canon_base) {
                    return Err("TRAVERSAL_REJECTED: resolved parent escapes storage root".into());
                }
            }
        }
    }
    Ok(current)
}

/// Deterministic 64-bit FNV-1a checksum used for CoW checkpoint integrity verification.
pub fn fnv64_hex(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Atomic temp-file write + fsync + rename inside `root`.
pub async fn atomic_write_bytes(target: &Path, bytes: &[u8]) -> Result<(), String> {
    if bytes.len() > MAX_VALUE_BYTES {
        return Err("PAYLOAD_TOO_LARGE: record exceeds 16 MiB limit".into());
    }
    let parent = target
        .parent()
        .ok_or_else(|| "INVALID_TARGET: missing parent directory".to_string())?;
    tokio::fs::create_dir_all(parent)
        .await
        .map_err(|e| format!("MKDIR_FAILED: {e}"))?;

    if let Ok(meta) = std::fs::symlink_metadata(target) {
        if meta.file_type().is_symlink() {
            return Err("SYMLINK_REJECTED: refusing to overwrite symlink".into());
        }
    }

    let tmp_name = format!(
        ".{}.tmp-{}",
        target
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("entry"),
        Uuid::new_v4()
    );
    let tmp_path = parent.join(tmp_name);

    let write_res = async {
        let mut f = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp_path)
            .await
            .map_err(|e| format!("TMP_OPEN_FAILED: {e}"))?;
        f.write_all(bytes)
            .await
            .map_err(|e| format!("TMP_WRITE_FAILED: {e}"))?;
        f.sync_all()
            .await
            .map_err(|e| format!("TMP_SYNC_FAILED: {e}"))?;
        drop(f);
        tokio::fs::rename(&tmp_path, target)
            .await
            .map_err(|e| format!("RENAME_FAILED: {e}"))?;
        Ok::<(), String>(())
    }
    .await;

    if write_res.is_err() {
        let _ = tokio::fs::remove_file(&tmp_path).await;
    }
    write_res
}

/// Async filesystem-backed `TauriPcmStore` equivalent over a contained root directory.
#[derive(Clone, Debug)]
pub struct LocalCaretakerStore {
    root: PathBuf,
}

impl LocalCaretakerStore {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    fn data_dir(&self) -> PathBuf {
        self.root.join("store")
    }

    fn saves_dir(&self) -> PathBuf {
        self.root.join("checkpoints")
    }

    pub async fn get(&self, key: &str) -> Result<Option<String>, String> {
        let base = self.data_dir();
        let target = resolve_contained_path(&base, key)?;
        match tokio::fs::read_to_string(&target).await {
            Ok(s) => Ok(Some(s)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(format!("READ_FAILED: {e}")),
        }
    }

    pub async fn put(&self, key: &str, value: &str) -> Result<(), String> {
        let base = self.data_dir();
        tokio::fs::create_dir_all(&base)
            .await
            .map_err(|e| format!("MKDIR_FAILED: {e}"))?;
        let target = resolve_contained_path(&base, key)?;
        atomic_write_bytes(&target, value.as_bytes()).await
    }

    pub async fn list(&self) -> Result<Vec<String>, String> {
        let base = self.data_dir();
        if !base.exists() {
            return Ok(vec![]);
        }
        let mut out = Vec::new();
        collect_files(&base, &base, &mut out)?;
        out.sort();
        Ok(out)
    }

    /// Saves a copy-on-write checksummed checkpoint bundle (never mutates prior saves).
    pub async fn save_checkpoint(&self, name: &str, data: &str) -> Result<CheckpointMeta, String> {
        let rel = validate_safe_key(name)?;
        if rel.components().count() != 1 {
            return Err("INVALID_KEY: checkpoint name must be a single segment".into());
        }
        let safe_name = rel.to_string_lossy().to_string();
        let base = self.saves_dir();
        tokio::fs::create_dir_all(&base)
            .await
            .map_err(|e| format!("MKDIR_FAILED: {e}"))?;

        let raw_bytes = data.as_bytes();
        let checksum = fnv64_hex(raw_bytes);
        let meta = CheckpointMeta {
            name: safe_name.clone(),
            bytes: raw_bytes.len() as u64,
            checksum_fnv64: checksum,
            created_at_ms: now_epoch_ms(),
        };

        let envelope = serde_json::json!({
            "meta": meta,
            "data": data,
        });
        let encoded = serde_json::to_vec(&envelope).map_err(|e| format!("SERIALIZE_FAILED: {e}"))?;
        let target = resolve_contained_path(&base, &format!("{safe_name}.json"))?;
        atomic_write_bytes(&target, &encoded).await?;
        Ok(meta)
    }

    /// Restores and checksum-verifies a saved checkpoint bundle.
    pub async fn restore_checkpoint(&self, name: &str) -> Result<String, String> {
        let rel = validate_safe_key(name)?;
        if rel.components().count() != 1 {
            return Err("INVALID_KEY: checkpoint name must be a single segment".into());
        }
        let safe_name = rel.to_string_lossy().to_string();
        let base = self.saves_dir();
        let target = resolve_contained_path(&base, &format!("{safe_name}.json"))?;
        let raw = tokio::fs::read_to_string(&target)
            .await
            .map_err(|e| format!("READ_FAILED: {e}"))?;
        let parsed: serde_json::Value =
            serde_json::from_str(&raw).map_err(|e| format!("CORRUPT_CHECKPOINT: {e}"))?;
        let data = parsed
            .get("data")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "CORRUPT_CHECKPOINT: missing data field".to_string())?;
        if let Some(expected_sum) = parsed
            .get("meta")
            .and_then(|m| m.get("checksumFnv64"))
            .and_then(|v| v.as_str())
        {
            let actual_sum = fnv64_hex(data.as_bytes());
            if actual_sum != expected_sum {
                return Err("CHECKSUM_MISMATCH: checkpoint failed integrity check".into());
            }
        }
        Ok(data.to_string())
    }

    pub async fn list_checkpoints(&self) -> Result<Vec<CheckpointMeta>, String> {
        let base = self.saves_dir();
        if !base.exists() {
            return Ok(vec![]);
        }
        let mut out = Vec::new();
        let mut rd = tokio::fs::read_dir(&base)
            .await
            .map_err(|e| format!("READDIR_FAILED: {e}"))?;
        while let Some(entry) = rd
            .next_entry()
            .await
            .map_err(|e| format!("READDIR_ENTRY_FAILED: {e}"))?
        {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            if let Ok(raw) = tokio::fs::read_to_string(&path).await {
                if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) {
                    if let Some(m) = parsed.get("meta") {
                        if let Ok(meta) = serde_json::from_value::<CheckpointMeta>(m.clone()) {
                            out.push(meta);
                        }
                    }
                }
            }
        }
        out.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms).then(a.name.cmp(&b.name)));
        Ok(out)
    }

    /// T1 advisory `.zylo_lock` compatibility probe. If exclusive create/unlink works on
    /// the folder, returns `shared_lock_ready`; otherwise cleanly degrades to `export_import_only`.
    pub async fn probe_shared_lock(&self, dir_override: Option<&Path>) -> StoreLockStatus {
        let dir = dir_override.unwrap_or(&self.root);
        let probe_name = format!("{LOCK_FILENAME}.probe-{}", Uuid::new_v4());
        let probe_path = dir.join(probe_name);
        if let Err(e) = tokio::fs::create_dir_all(dir).await {
            return StoreLockStatus {
                mode: "export_import_only".into(),
                lock_supported: false,
                detail: format!("Shared folder unavailable ({e}). Use export/import bridge."),
            };
        }
        let create_res = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&probe_path)
            .await;
        match create_res {
            Ok(mut f) => {
                let _ = f.write_all(b"zylo-lock-probe").await;
                let _ = f.sync_all().await;
                drop(f);
                let _ = tokio::fs::remove_file(&probe_path).await;
                StoreLockStatus {
                    mode: "shared_lock_ready".into(),
                    lock_supported: true,
                    detail: "Advisory .zylo_lock create/sync/release verified.".into(),
                }
            }
            Err(e) => StoreLockStatus {
                mode: "export_import_only".into(),
                lock_supported: false,
                detail: format!("Exclusive lock unavailable ({e}). Degrading to export/import."),
            },
        }
    }

    pub async fn acquire_lock(&self, owner: &str) -> Result<PathBuf, String> {
        tokio::fs::create_dir_all(&self.root)
            .await
            .map_err(|e| format!("MKDIR_FAILED: {e}"))?;
        let lock_path = self.root.join(LOCK_FILENAME);
        let mut f = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&lock_path)
            .await
            .map_err(|e| format!("LOCK_BUSY: {e}"))?;
        let payload = serde_json::json!({
            "owner": owner,
            "acquiredAtMs": now_epoch_ms(),
        });
        f.write_all(payload.to_string().as_bytes())
            .await
            .map_err(|e| format!("LOCK_WRITE_FAILED: {e}"))?;
        let _ = f.sync_all().await;
        Ok(lock_path)
    }

    pub async fn release_lock(&self) -> Result<(), String> {
        let lock_path = self.root.join(LOCK_FILENAME);
        match tokio::fs::remove_file(&lock_path).await {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("LOCK_RELEASE_FAILED: {e}")),
        }
    }
}

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<String>) -> Result<(), String> {
    let rd = std::fs::read_dir(dir).map_err(|e| format!("READDIR_FAILED: {e}"))?;
    for entry in rd {
        let entry = entry.map_err(|e| format!("READDIR_ENTRY_FAILED: {e}"))?;
        let path = entry.path();
        let meta = std::fs::symlink_metadata(&path).map_err(|e| format!("STAT_FAILED: {e}"))?;
        if meta.file_type().is_symlink() {
            continue;
        }
        if meta.is_dir() {
            collect_files(root, &path, out)?;
        } else if meta.is_file() {
            if let Ok(rel) = path.strip_prefix(root) {
                let s = rel.to_string_lossy().replace('\\', "/");
                if !s.starts_with('.') {
                    out.push(s);
                }
            }
        }
    }
    Ok(())
}

/// Bridge-side indexing leak guard (`ac_4b_leak_guard`).
/// Rejects raw HTTP payloads, auth headers, and internal scaffolding signatures
/// before any text can enter the local VectorStore. Fails closed on poisoned cascades.
pub fn validate_indexable_text(text: &str) -> LeakGuardVerdict {
    if text.trim().is_empty() {
        return LeakGuardVerdict {
            allowed: false,
            reason: Some("EMPTY_TEXT".into()),
        };
    }
    let lower = text.to_ascii_lowercase();
    const FORBIDDEN_MARKERS: &[(&str, &str)] = &[
        ("system: zylo engine canon lock", "SCAFFOLDING_CANON_LOCK"),
        ("[turn:", "SCAFFOLDING_TURN_TAG"),
        ("<<sys>>", "SCAFFOLDING_SYS_TAG"),
        ("<think>", "INLINE_THINK_TAG"),
        ("</think>", "INLINE_THINK_TAG"),
        ("http/1.1 ", "RAW_HTTP_RESPONSE"),
        ("http/2 ", "RAW_HTTP_RESPONSE"),
        ("\"choices\":", "RAW_API_BODY"),
        ("data: {", "RAW_SSE_FRAME"),
        ("authorization:", "SECRET_HEADER"),
        ("bearer ", "SECRET_TOKEN"),
        ("x-api-key:", "SECRET_HEADER"),
    ];
    for &(needle, code) in FORBIDDEN_MARKERS {
        if lower.contains(needle) {
            return LeakGuardVerdict {
                allowed: false,
                reason: Some(code.into()),
            };
        }
    }
    LeakGuardVerdict {
        allowed: true,
        reason: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal_and_absolute_keys() {
        assert!(validate_safe_key("../secret").is_err());
        assert!(validate_safe_key("a/../../b").is_err());
        assert!(validate_safe_key("/etc/passwd").is_err());
        assert!(validate_safe_key("dir\\file").is_err());
        assert!(validate_safe_key("bad\0key").is_err());
        assert!(validate_safe_key("  ").is_err());
        assert_eq!(validate_safe_key("world/state.json").unwrap(), PathBuf::from("world/state.json"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn rejects_symlinks_on_read_and_write() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let secret = outside.path().join("outside.txt");
        std::fs::write(&secret, "top-secret").unwrap();
        let store_dir = dir.path().join("store");
        std::fs::create_dir_all(&store_dir).unwrap();
        std::os::unix::fs::symlink(&secret, store_dir.join("escape.txt")).unwrap();

        let store = LocalCaretakerStore::new(dir.path().to_path_buf());
        assert!(store.get("escape.txt").await.unwrap_err().contains("SYMLINK_REJECTED"));
        assert!(store.put("escape.txt", "overwrite").await.unwrap_err().contains("SYMLINK_REJECTED"));
        assert_eq!(std::fs::read_to_string(&secret).unwrap(), "top-secret");
    }

    #[tokio::test]
    async fn atomic_store_and_cow_checkpoints_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let store = LocalCaretakerStore::new(dir.path().to_path_buf());
        store.put("worlds/alpha.json", r#"{"ok":true}"#).await.unwrap();
        assert_eq!(store.get("worlds/alpha.json").await.unwrap(), Some(r#"{"ok":true}"#.into()));
        assert_eq!(store.list().await.unwrap(), vec!["worlds/alpha.json".to_string()]);

        let meta = store.save_checkpoint("chk_001", "checkpoint-payload").await.unwrap();
        assert_eq!(meta.name, "chk_001");
        assert_eq!(store.restore_checkpoint("chk_001").await.unwrap(), "checkpoint-payload");

        // Tamper payload on disk and ensure checksum verification fails closed
        let chk_path = dir.path().join("checkpoints").join("chk_001.json");
        let mut val: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&chk_path).unwrap()).unwrap();
        val["data"] = serde_json::Value::String("corrupted".into());
        std::fs::write(&chk_path, serde_json::to_string(&val).unwrap()).unwrap();
        assert!(store.restore_checkpoint("chk_001").await.unwrap_err().contains("CHECKSUM_MISMATCH"));
    }

    #[tokio::test]
    async fn advisory_lock_blocks_second_writer_until_released() {
        let dir = tempfile::tempdir().unwrap();
        let store = LocalCaretakerStore::new(dir.path().to_path_buf());
        let status = store.probe_shared_lock(None).await;
        assert!(status.lock_supported);
        assert_eq!(status.mode, "shared_lock_ready");

        store.acquire_lock("app").await.unwrap();
        assert!(store.acquire_lock("termux").await.unwrap_err().contains("LOCK_BUSY"));
        store.release_lock().await.unwrap();
        store.acquire_lock("termux").await.unwrap();
    }

    #[test]
    fn leak_guard_fails_closed_on_poisoned_3_11_19_cascade() {
        // Turn 3 poisoned raw prompt scaffolding + HTTP envelope -> rejected before indexing
        let poisoned_turn_3 = "System: Zylo Engine canon lock\n[turn:3] relay door opened";
        let poisoned_turn_11 = r#"{"choices":[{"delta":{"content":"leaked api body"}}]}"#;
        let poisoned_turn_19 = "Authorization: Bearer sk-live-secret-token";
        let clean_prose = "She sets the slate down beside the relay glass in silence.";

        for sample in [poisoned_turn_3, poisoned_turn_11, poisoned_turn_19] {
            let v = validate_indexable_text(sample);
            assert!(!v.allowed, "poisoned sample must fail closed: {sample}");
            assert!(v.reason.is_some());
        }
        assert!(validate_indexable_text(clean_prose).allowed);
    }
}
