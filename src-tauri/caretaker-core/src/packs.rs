//! Pure-data DLC Pack Manager (`Settings -> Packs`) with resumable `.part` downloads,
//! incremental SHA-256 verification, atomic rename, clean removal, a future-proof
//! local AI engine-hook trait (zero Linux PanVK bundled), and hard-disabled Needle 3
//! telemetry checks.

use crate::http_sse::is_loopback_url;
use crate::storage::{atomic_write_bytes, validate_safe_key};
use crate::types::{PackCatalogEntry, PackKind, PackProgressEvent, PackProgressStage};
use futures_util::StreamExt;
use reqwest::Client;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::io::AsyncWriteExt;

/// Clean native engine-hook slot so a compact Vulkan/LiteRT runtime can attach later
/// to downloaded DLC model packs without changing the Pack Manager contract.
pub trait LocalAiEngineHook: Send + Sync {
    fn id(&self) -> &'static str;
    fn is_loaded(&self, pack_id: &str) -> bool;
    fn load_pack(&self, pack_id: &str, payload_path: &Path) -> Result<(), String>;
    fn unload_pack(&self, pack_id: &str);
}

#[derive(Default)]
pub struct EmptyLocalEngineHook;

impl LocalAiEngineHook for EmptyLocalEngineHook {
    fn id(&self) -> &'static str {
        "none"
    }
    fn is_loaded(&self, _pack_id: &str) -> bool {
        false
    }
    fn load_pack(&self, _pack_id: &str, _payload_path: &Path) -> Result<(), String> {
        Ok(())
    }
    fn unload_pack(&self, _pack_id: &str) {}
}

/// Hard-disabled telemetry posture required before Cactus Needle 3 can ever activate.
pub struct NeedleTelemetryGuard;

impl NeedleTelemetryGuard {
    pub const REQUIRED_ENV: &'static [(&'static str, &'static str)] = &[
        ("NEEDLE_TELEMETRY", "0"),
        ("CACTUS_TELEMETRY", "0"),
        ("DO_NOT_TRACK", "1"),
    ];

    pub fn enforced_env_pairs() -> Vec<(String, String)> {
        Self::REQUIRED_ENV
            .iter()
            .map(|(k, v)| ((*k).to_string(), (*v).to_string()))
            .collect()
    }

    /// Blocks known analytics/telemetry hosts strictly for local DLC runtimes.
    pub fn is_outbound_host_denied(host: &str) -> bool {
        let lower = host.trim().to_ascii_lowercase();
        const DENIED_SUFFIXES: &[&str] = &[
            "telemetry.cactuscompute.com",
            "analytics.cactuscompute.com",
            "posthog.com",
            "segment.io",
            "sentry.io",
            "mixpanel.com",
            "amplitude.com",
        ];
        DENIED_SUFFIXES
            .iter()
            .any(|s| lower == *s || lower.ends_with(&format!(".{s}")))
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    hex_encode(&digest)
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

pub fn is_valid_sha256_hex(raw: &str) -> bool {
    let s = raw.trim();
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

pub fn extended_pack_catalog() -> Vec<PackCatalogEntry> {
    let mut base = crate::types::default_pack_catalog();
    base.push(PackCatalogEntry {
        id: "pack_stage3d_instrument".into(),
        title: "3D Stage Packs (.glb)".into(),
        kind: PackKind::Stage3d,
        version: "1.0.0".into(),
        size_bytes: 12 * 1024 * 1024,
        spdx_license: "Apache-2.0".into(),
        description: "Optional non-directive .glb scene geometry and textures for spatial views.".into(),
        license_fence: "Pure data meshes only; zero executable code and optional for text play.".into(),
        sha256_prefix: "manifest-verified".into(),
        installed: false,
        disk_bytes: 0,
        capabilities: vec!["stage_3d".into()],
    });
    base
}

#[derive(Clone)]
pub struct PackManager {
    root: PathBuf,
}

impl PackManager {
    pub fn new(app_local_data_dir: PathBuf) -> Self {
        Self {
            root: app_local_data_dir.join("packs"),
        }
    }

    fn pack_dir(&self, pack_id: &str, version: &str) -> Result<PathBuf, String> {
        let p = validate_safe_key(pack_id)?;
        let v = validate_safe_key(version)?;
        if p.components().count() != 1 || v.components().count() != 1 {
            return Err("INVALID_PACK_ID: must be single path segment".into());
        }
        Ok(self.root.join(p).join(v))
    }

    pub fn list(&self) -> Vec<PackCatalogEntry> {
        let mut items = extended_pack_catalog();
        for entry in &mut items {
            if let Ok(dir) = self.pack_dir(&entry.id, &entry.version) {
                let meta_path = dir.join("manifest.json");
                let payload_path = dir.join("payload.bin");
                if meta_path.is_file() && payload_path.is_file() {
                    let bytes = std::fs::metadata(&payload_path).map(|m| m.len()).unwrap_or(0);
                    entry.installed = true;
                    entry.disk_bytes = bytes;
                    if let Ok(raw) = std::fs::read_to_string(&meta_path) {
                        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                            if let Some(sha) = val.get("sha256").and_then(|v| v.as_str()) {
                                entry.sha256_prefix = sha.chars().take(12).collect();
                            }
                        }
                    }
                }
            }
        }
        items
    }

    /// Downloads a pure-data pack with resumable `.part` streaming, verifies SHA-256 strictly
    /// before atomic rename, and rejects non-HTTPS URLs (except loopback for local tests).
    pub async fn install_verified_url<F>(
        &self,
        pack_id: &str,
        version: &str,
        source_url: &str,
        expected_sha256: &str,
        hook: &dyn LocalAiEngineHook,
        emit: F,
    ) -> Result<PackCatalogEntry, String>
    where
        F: Fn(PackProgressEvent) + Send + Sync,
    {
        let expected = expected_sha256.trim().to_ascii_lowercase();
        if !is_valid_sha256_hex(&expected) {
            return Err("INVALID_SHA256: expected 64-character hex digest".into());
        }
        let parsed = reqwest::Url::parse(source_url.trim())
            .map_err(|e| format!("INVALID_URL: {e}"))?;
        let host = parsed.host_str().unwrap_or("");
        if NeedleTelemetryGuard::is_outbound_host_denied(host) {
            return Err("TELEMETRY_HOST_BLOCKED: outbound host is denied".into());
        }
        if parsed.scheme() != "https" && !(parsed.scheme() == "http" && is_loopback_url(parsed.as_str())) {
            return Err("INSECURE_URL: pack downloads require HTTPS (loopback HTTP allowed for tests)".into());
        }

        let dir = self.pack_dir(pack_id, version)?;
        tokio::fs::create_dir_all(&dir)
            .await
            .map_err(|e| format!("PACK_MKDIR_FAILED: {e}"))?;
        let part_path = dir.join("payload.bin.part");
        let final_path = dir.join("payload.bin");

        let mut existing_len = tokio::fs::metadata(&part_path)
            .await
            .map(|m| m.len())
            .unwrap_or(0);

        let client = Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .timeout(Duration::from_secs(600))
            .build()
            .map_err(|e| format!("PACK_CLIENT_FAILED: {e}"))?;

        let mut req = client.get(parsed);
        if existing_len > 0 {
            req = req.header("Range", format!("bytes={existing_len}-"));
        }
        let resp = req
            .send()
            .await
            .map_err(|e| format!("PACK_DOWNLOAD_FAILED: {e}"))?;

        let status = resp.status();
        let append = status.as_u16() == 206 && existing_len > 0;
        if !status.is_success() {
            return Err(format!("PACK_HTTP_ERROR: status {status}"));
        }
        if !append {
            existing_len = 0;
        }
        let content_len = resp.content_length().unwrap_or(0);
        let total_bytes = existing_len.saturating_add(content_len);

        let mut file = if append {
            tokio::fs::OpenOptions::new()
                .append(true)
                .open(&part_path)
                .await
                .map_err(|e| format!("PACK_OPEN_FAILED: {e}"))?
        } else {
            tokio::fs::OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(true)
                .open(&part_path)
                .await
                .map_err(|e| format!("PACK_OPEN_FAILED: {e}"))?
        };

        let mut downloaded = existing_len;
        let mut last_reported = 0u64;
        let mut stream = resp.bytes_stream();
        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.map_err(|e| format!("PACK_STREAM_ERROR: {e}"))?;
            file.write_all(&chunk)
                .await
                .map_err(|e| format!("PACK_WRITE_FAILED: {e}"))?;
            downloaded = downloaded.saturating_add(chunk.len() as u64);
            if downloaded - last_reported >= 64 * 1024 || (total_bytes > 0 && downloaded == total_bytes) {
                last_reported = downloaded;
                emit(PackProgressEvent {
                    pack_id: pack_id.into(),
                    downloaded_bytes: downloaded,
                    total_bytes,
                    stage: PackProgressStage::Downloading,
                    message: None,
                });
            }
        }
        file.sync_all()
            .await
            .map_err(|e| format!("PACK_SYNC_FAILED: {e}"))?;
        drop(file);

        emit(PackProgressEvent {
            pack_id: pack_id.into(),
            downloaded_bytes: downloaded,
            total_bytes: total_bytes.max(downloaded),
            stage: PackProgressStage::Verifying,
            message: Some("Verifying SHA-256 digest.".into()),
        });

        let part_bytes = tokio::fs::read(&part_path)
            .await
            .map_err(|e| format!("PACK_VERIFY_READ_FAILED: {e}"))?;
        let actual_sha = sha256_hex(&part_bytes);
        if actual_sha != expected {
            let _ = tokio::fs::remove_file(&part_path).await;
            emit(PackProgressEvent {
                pack_id: pack_id.into(),
                downloaded_bytes: downloaded,
                total_bytes: total_bytes.max(downloaded),
                stage: PackProgressStage::Error,
                message: Some("SHA-256 verification failed. Partial file removed.".into()),
            });
            return Err(format!(
                "SHA256_MISMATCH: expected {}, got {}",
                &expected[..12],
                &actual_sha[..12]
            ));
        }

        tokio::fs::rename(&part_path, &final_path)
            .await
            .map_err(|e| format!("PACK_RENAME_FAILED: {e}"))?;

        let manifest_json = serde_json::json!({
            "id": pack_id,
            "version": version,
            "sha256": actual_sha,
            "bytes": part_bytes.len(),
            "telemetryEnv": NeedleTelemetryGuard::enforced_env_pairs(),
        });
        atomic_write_bytes(
            &dir.join("manifest.json"),
            serde_json::to_string_pretty(&manifest_json)
                .map_err(|e| e.to_string())?
                .as_bytes(),
        )
        .await?;

        let _ = hook.load_pack(pack_id, &final_path);

        emit(PackProgressEvent {
            pack_id: pack_id.into(),
            downloaded_bytes: part_bytes.len() as u64,
            total_bytes: part_bytes.len() as u64,
            stage: PackProgressStage::Ready,
            message: Some("Pack verified and ready.".into()),
        });

        self.list()
            .into_iter()
            .find(|p| p.id == pack_id)
            .ok_or_else(|| "PACK_NOT_IN_CATALOG".into())
    }

    pub async fn remove(&self, pack_id: &str, hook: &dyn LocalAiEngineHook) -> Result<(), String> {
        let seg = validate_safe_key(pack_id)?;
        if seg.components().count() != 1 {
            return Err("INVALID_PACK_ID".into());
        }
        hook.unload_pack(pack_id);
        let dir = self.root.join(seg);
        if dir.exists() {
            tokio::fs::remove_dir_all(&dir)
                .await
                .map_err(|e| format!("PACK_REMOVE_FAILED: {e}"))?;
        }
        Ok(())
    }
}

/// Streams a `.litertlm` or `.task` model file into `models_dir` with atomic `.part` rename
/// and optional 64-char SHA-256 digest verification. Rejects non-HTTPS URLs (except loopback for tests).
pub async fn download_model_file<F>(
    models_dir: PathBuf,
    source_url: &str,
    file_name: Option<&str>,
    expected_sha256: Option<&str>,
    emit: F,
) -> Result<serde_json::Value, String>
where
    F: Fn(serde_json::Value) + Send + Sync,
{
    let clean_url = source_url.trim();
    let parsed = reqwest::Url::parse(clean_url).map_err(|e| format!("INVALID_URL: {e}"))?;
    let host = parsed.host_str().unwrap_or("");
    if NeedleTelemetryGuard::is_outbound_host_denied(host) {
        return Err("TELEMETRY_HOST_BLOCKED: outbound host is denied".into());
    }
    if parsed.scheme() != "https"
        && !(parsed.scheme() == "http" && is_loopback_url(parsed.as_str()))
    {
        return Err("INSECURE_URL: model downloads require HTTPS.".into());
    }

    let derived_name = file_name
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or_else(|| {
            parsed
                .path_segments()
                .and_then(|mut segs| segs.next_back())
                .filter(|s| !s.is_empty())
                .unwrap_or("model.litertlm")
                .to_string()
        });
    let safe_name: String = derived_name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-') {
                c
            } else {
                '_'
            }
        })
        .collect::<String>()
        .trim_matches('.')
        .to_string();
    let lower = safe_name.to_ascii_lowercase();
    if !(lower.ends_with(".litertlm") || lower.ends_with(".task")) {
        return Err("INVALID_EXTENSION: model URL must point to a .litertlm or .task file.".into());
    }

    let expected_opt = expected_sha256
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_ascii_lowercase());
    if let Some(ref exp) = expected_opt {
        if !is_valid_sha256_hex(exp) {
            return Err("INVALID_SHA256: provide a 64-character hex digest or leave blank.".into());
        }
    }

    tokio::fs::create_dir_all(&models_dir)
        .await
        .map_err(|e| format!("MKDIR_FAILED: {e}"))?;
    let part_path = models_dir.join(format!("{safe_name}.part"));
    let final_path = models_dir.join(&safe_name);

    let client = Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("CLIENT_ERROR: {e}"))?;
    let resp = client
        .get(parsed)
        .send()
        .await
        .map_err(|e| format!("DOWNLOAD_FAILED: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP_{}: download failed.", resp.status().as_u16()));
    }
    let total = resp.content_length().unwrap_or(0);
    let mut file = tokio::fs::File::create(&part_path)
        .await
        .map_err(|e| format!("CREATE_FAILED: {e}"))?;
    let mut hasher = Sha256::new();
    let mut copied: u64 = 0;
    let mut last_emit = std::time::Instant::now();
    let mut stream = resp.bytes_stream();

    while let Some(chunk_res) = stream.next().await {
        let chunk = chunk_res.map_err(|e| format!("STREAM_FAILED: {e}"))?;
        file.write_all(&chunk)
            .await
            .map_err(|e| format!("WRITE_FAILED: {e}"))?;
        if expected_opt.is_some() {
            hasher.update(&chunk);
        }
        copied += chunk.len() as u64;
        if last_emit.elapsed() >= Duration::from_millis(200) {
            last_emit = std::time::Instant::now();
            emit(serde_json::json!({
                "fileName": safe_name,
                "copiedBytes": copied,
                "totalBytes": total,
                "stage": "downloading",
            }));
        }
    }
    file.flush()
        .await
        .map_err(|e| format!("FLUSH_FAILED: {e}"))?;
    drop(file);

    if let Some(exp) = expected_opt {
        let got = hex_encode(&hasher.finalize());
        if got != exp {
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err("SHA256_MISMATCH: downloaded model digest did not match.".into());
        }
    }

    tokio::fs::rename(&part_path, &final_path)
        .await
        .map_err(|e| format!("RENAME_FAILED: {e}"))?;
    emit(serde_json::json!({
        "fileName": safe_name,
        "copiedBytes": copied,
        "totalBytes": copied,
        "stage": "ready",
        "message": format!("Downloaded {safe_name}."),
    }));

    Ok(serde_json::json!({
        "fileName": safe_name,
        "path": final_path.to_string_lossy(),
        "sizeBytes": copied,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn needle_telemetry_guard_hard_disables_env_and_denies_telemetry_hosts() {
        let env = NeedleTelemetryGuard::enforced_env_pairs();
        assert!(env.contains(&("NEEDLE_TELEMETRY".into(), "0".into())));
        assert!(env.contains(&("CACTUS_TELEMETRY".into(), "0".into())));
        assert!(env.contains(&("DO_NOT_TRACK".into(), "1".into())));
        assert!(NeedleTelemetryGuard::is_outbound_host_denied("telemetry.cactuscompute.com"));
        assert!(NeedleTelemetryGuard::is_outbound_host_denied("eu.posthog.com"));
        assert!(!NeedleTelemetryGuard::is_outbound_host_denied("huggingface.co"));
    }

    #[tokio::test]
    async fn downloads_resumes_verifies_sha256_and_rejects_tampered_pack() {
        let payload = b"zylo-pure-data-pack-payload-v1";
        let good_sha = sha256_hex(payload);

        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let payload_copy = payload.to_vec();
        tokio::spawn(async move {
            for _ in 0..2 {
                if let Ok((mut sock, _)) = listener.accept().await {
                    let mut buf = [0u8; 1024];
                    let n = sock.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    if req.contains("Range: bytes=5-") {
                        let rest = &payload_copy[5..];
                        let hdr = format!(
                            "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            rest.len()
                        );
                        let _ = sock.write_all(hdr.as_bytes()).await;
                        let _ = sock.write_all(rest).await;
                    } else {
                        let hdr = format!(
                            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            payload_copy.len()
                        );
                        let _ = sock.write_all(hdr.as_bytes()).await;
                        let _ = sock.write_all(&payload_copy).await;
                    }
                }
            }
        });

        let tmp = tempfile::tempdir().unwrap();
        let mgr = PackManager::new(tmp.path().to_path_buf());
        let hook = EmptyLocalEngineHook;

        // 1. Tampered digest fails closed & deletes .part
        let bad_sha = "0".repeat(64);
        let url = format!("http://{addr}/pack.bin");
        let err = mgr
            .install_verified_url("pack_tts_kitten_en", "0.8.0", &url, &bad_sha, &hook, |_| {})
            .await
            .unwrap_err();
        assert!(err.contains("SHA256_MISMATCH"));
        assert!(!tmp.path().join("packs/pack_tts_kitten_en/0.8.0/payload.bin.part").exists());

        // 2. Seed partial bytes and verify HTTP Range resume + SHA-256 commit
        let ver_dir = tmp.path().join("packs/pack_tts_kitten_en/0.8.0");
        std::fs::create_dir_all(&ver_dir).unwrap();
        std::fs::write(ver_dir.join("payload.bin.part"), &payload[..5]).unwrap();

        let entry = mgr
            .install_verified_url("pack_tts_kitten_en", "0.8.0", &url, &good_sha, &hook, |_| {})
            .await
            .unwrap();
        assert!(entry.installed);
        assert_eq!(entry.disk_bytes, payload.len() as u64);
        assert_eq!(entry.sha256_prefix, &good_sha[..12]);

        mgr.remove("pack_tts_kitten_en", &hook).await.unwrap();
        let listed = mgr.list();
        assert!(!listed.iter().find(|p| p.id == "pack_tts_kitten_en").unwrap().installed);
    }

    #[tokio::test]
    async fn downloads_litertlm_model_validates_extension_and_sha256() {
        let tmp = tempfile::tempdir().unwrap();
        let models_dir = tmp.path().join("models");

        // Rejects unsupported extension before network call
        let bad_ext = download_model_file(
            models_dir.clone(),
            "https://example.com/weights.bin",
            None,
            None,
            |_| {},
        )
        .await
        .unwrap_err();
        assert!(bad_ext.contains("INVALID_EXTENSION"));

        // Rejects non-HTTPS non-loopback URL
        let insecure = download_model_file(
            models_dir.clone(),
            "http://example.com/model.litertlm",
            None,
            None,
            |_| {},
        )
        .await
        .unwrap_err();
        assert!(insecure.contains("INSECURE_URL"));

        let payload = b"litertlm-mock-bytes-1234";
        let good_sha = sha256_hex(payload);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let payload_copy = payload.to_vec();
        tokio::spawn(async move {
            for _ in 0..2 {
                if let Ok((mut sock, _)) = listener.accept().await {
                    let mut buf = [0u8; 512];
                    let _ = sock.read(&mut buf).await;
                    let hdr = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        payload_copy.len()
                    );
                    let _ = sock.write_all(hdr.as_bytes()).await;
                    let _ = sock.write_all(&payload_copy).await;
                }
            }
        });

        let url = format!("http://{addr}/gemma-test.litertlm");
        let bad_sha = "f".repeat(64);
        let err = download_model_file(models_dir.clone(), &url, None, Some(&bad_sha), |_| {})
            .await
            .unwrap_err();
        assert!(err.contains("SHA256_MISMATCH"));
        assert!(!models_dir.join("gemma-test.litertlm.part").exists());

        let ok = download_model_file(models_dir.clone(), &url, None, Some(&good_sha), |_| {})
            .await
            .unwrap();
        assert_eq!(ok["fileName"], "gemma-test.litertlm");
        assert_eq!(ok["sizeBytes"], payload.len() as u64);
        assert!(models_dir.join("gemma-test.litertlm").is_file());
    }
}

