//! Contained SAF byte-copy staging reader with strict size/depth/path/symlink caps.
//! Reads bytes staged by Android Kotlin (`content://` -> `filesDir/saf_staging/<id>/`)
//! and hands raw bytes (UTF-8 or base64) to the TypeScript clean-room importers.

use crate::storage::resolve_contained_path;
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

pub const MAX_SAF_READ_BYTES: u64 = 16 * 1024 * 1024; // 16 MiB cap matching M0 import-core

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SafStagedFilePayload {
    pub rel_path: String,
    pub bytes: u64,
    pub encoding: String, // "utf8" | "base64"
    pub data: String,
}

pub struct SafStagingReader {
    root: PathBuf,
}

impl SafStagingReader {
    pub fn new(files_dir: PathBuf) -> Self {
        Self {
            root: files_dir.join("saf_staging"),
        }
    }

    pub async fn read_staged(&self, staging_id: &str, rel_path: &str) -> Result<SafStagedFilePayload, String> {
        let base = resolve_contained_path(&self.root, staging_id)?;
        let target = resolve_contained_path(&base, rel_path)?;
        let meta = tokio::fs::metadata(&target)
            .await
            .map_err(|e| format!("SAF_READ_STAT_FAILED: {e}"))?;
        if !meta.is_file() {
            return Err("SAF_NOT_A_FILE".into());
        }
        if meta.len() > MAX_SAF_READ_BYTES {
            return Err("SAF_FILE_TOO_LARGE: exceeds 16 MiB import cap".into());
        }
        let raw = tokio::fs::read(&target)
            .await
            .map_err(|e| format!("SAF_READ_FAILED: {e}"))?;
        let is_binary = matches!(
            target.extension().and_then(|e| e.to_str()).map(|s| s.to_ascii_lowercase()).as_deref(),
            Some("png" | "jpg" | "jpeg" | "webp" | "glb" | "bin")
        );
        if is_binary {
            Ok(SafStagedFilePayload {
                rel_path: rel_path.into(),
                bytes: raw.len() as u64,
                encoding: "base64".into(),
                data: base64::engine::general_purpose::STANDARD.encode(&raw),
            })
        } else {
            let text = String::from_utf8(raw)
                .map_err(|_| "SAF_INVALID_UTF8: expected UTF-8 text import file".to_string())?;
            Ok(SafStagedFilePayload {
                rel_path: rel_path.into(),
                bytes: text.len() as u64,
                encoding: "utf8".into(),
                data: text,
            })
        }
    }

    pub async fn clear_staging(&self, staging_id: &str) -> Result<(), String> {
        let base = resolve_contained_path(&self.root, staging_id)?;
        if base.exists() {
            tokio::fs::remove_dir_all(&base)
                .await
                .map_err(|e| format!("SAF_CLEANUP_FAILED: {e}"))?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn reads_text_and_binary_staged_files_and_rejects_traversal() {
        let dir = tempfile::tempdir().unwrap();
        let st = dir.path().join("saf_staging/batch_1");
        std::fs::create_dir_all(&st).unwrap();
        std::fs::write(st.join("card.json"), r#"{"spec":"chara_card_v3"}"#).unwrap();
        std::fs::write(st.join("card.png"), b"\x89PNG\r\n\x1a\n").unwrap();

        let reader = SafStagingReader::new(dir.path().to_path_buf());
        let txt = reader.read_staged("batch_1", "card.json").await.unwrap();
        assert_eq!(txt.encoding, "utf8");
        assert!(txt.data.contains("chara_card_v3"));

        let bin = reader.read_staged("batch_1", "card.png").await.unwrap();
        assert_eq!(bin.encoding, "base64");

        assert!(reader.read_staged("batch_1", "../escape").await.is_err());
        reader.clear_staging("batch_1").await.unwrap();
        assert!(!st.exists());
    }
}
