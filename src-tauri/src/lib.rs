//! Zylo Eye — Tauri v2 Native Bridge (Android + Desktop)
//!
//! Matches `apps/eye/src/native/bridge.ts` command surface exactly.
//! Rust moves bytes, holds OS handles, senses hardware, and guards secrets.
//! Never parses story semantics or touches frozen core.

use aes_gcm::{aead::{Aead, AeadCore, KeyInit, OsRng}, Aes256Gcm, Nonce};
use eventsource_stream::Eventsource;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{
    command, AppHandle, Emitter, Manager, Runtime, State, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_haptics::HapticFeedbackKind;
use tempfile::tempdir;
use tokio::sync::broadcast;

// --- Types matching bridge.ts ---

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SystemInsets {
    pub top: i32,
    pub bottom: i32,
    pub left: i32,
    pub right: i32,
    pub ime_bottom: i32,
    pub nav_mode: String, // "gesture" | "buttons" | "unknown"
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "lowercase")]
pub enum AppLifecyclePhase {
    Foreground,
    Paused,
    Stopped,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "lowercase")]
pub enum ThermalLevel {
    Nominal,
    Fair,
    Serious,
    Critical,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct LifecyclePayload {
    pub state: AppLifecyclePhase,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thermal: Option<ThermalLevel>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub low_power: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct NativeHardwareInfo {
    pub source: String, // "tauri" | "web"
    pub soc: String,
    pub ram_bytes: Option<u64>,
    pub avail_storage_bytes: Option<u64>,
    pub battery_pct: Option<u8>,
    pub charging: Option<bool>,
    pub thermal: ThermalLevel,
    pub graphics_backend: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "lowercase")]
pub enum PackKind {
    Archivist,
    Tts,
    Stage3d,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PackCatalogEntry {
    pub id: String,
    pub title: String,
    pub kind: PackKind,
    pub version: String,
    pub size_bytes: u64,
    pub spdx_license: String,
    pub description: String,
    pub license_fence: String,
    pub sha256_prefix: String,
    pub installed: bool,
    pub disk_bytes: u64,
    pub capabilities: Vec<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "lowercase")]
pub enum PackProgressStage {
    Downloading,
    Verifying,
    Ready,
    Error,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct PackProgressEvent {
    pub pack_id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub stage: PackProgressStage,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct SyncStatusSnapshot {
    pub enabled: bool,
    pub connected: bool,
    pub repo: Option<String>,
    pub last_synced_at: Option<String>,
    pub pending_commits: u32,
    #[serde(rename = "backend")]
    pub backend_type: String, // "local_only" | "github_private"
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct GithubDeviceChallenge {
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in_sec: u32,
    pub supported: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct TtsChunkEvent {
    pub speaker_id: String,
    pub sample_rate: u32,
    pub pcm_base64: String,
    pub done: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "lowercase")]
pub enum HapticKind {
    Selection,
    Light,
    Medium,
    Heavy,
    Success,
    Warning,
}

// --- Vault Storage ---

#[derive(Clone)]
struct VaultState {
    store: Arc<Mutex<HashMap<String, Vec<u8>>>>,
    // For desktop: encrypted via stronghold (stubbed here)
}

impl VaultState {
    fn new() -> Self {
        Self {
            store: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

// --- Pack Management ---

#[derive(Clone)]
struct PackState {
    catalog: Arc<Mutex<Vec<PackCatalogEntry>>>,
    progress_tx: broadcast::Sender<PackProgressEvent>,
}

impl PackState {
    fn new() -> Self {
        let (tx, _rx) = broadcast::channel(32);
        Self {
            catalog: Arc::new(Mutex::new(Self::default_catalog())),
            progress_tx: tx,
        }
    }

    fn default_catalog() -> Vec<PackCatalogEntry> {
        vec![
            PackCatalogEntry {
                id: "pack_archivist_needle3".into(),
                title: "Local Archivist".into(),
                kind: PackKind::Archivist,
                version: "1.0.0".into(),
                size_bytes: 44 * 1024 * 1024,
                spdx_license: "Apache-2.0".into(),
                description: "Grammar-constrained extraction, episode-close notes, and local embeddings via Needle 3.".into(),
                license_fence: "Telemetry hard-disabled (NEEDLE_TELEMETRY=0, CACTUS_TELEMETRY=0, DO_NOT_TRACK=1).".into(),
                sha256_prefix: "manifest-verified".into(),
                installed: false,
                disk_bytes: 0,
                capabilities: vec!["extraction".into(), "embeddings".into()],
            },
            PackCatalogEntry {
                id: "pack_tts_phonon_en".into(),
                title: "Scene Voice · Phonon 31M".into(),
                kind: PackKind::Tts,
                version: "1.0.0".into(),
                size_bytes: 64 * 1024 * 1024,
                spdx_license: "Apache-2.0".into(),
                description: "165 built-in English voices with 80 ms frame streaming for speaker playback.".into(),
                license_fence: "English 31M model only; multilingual/smaller CC BY-NC checkpoints excluded.".into(),
                sha256_prefix: "manifest-verified".into(),
                installed: false,
                disk_bytes: 0,
                capabilities: vec!["tts_scene".into(), "multi_speaker".into()],
            },
            PackCatalogEntry {
                id: "pack_tts_kitten_en".into(),
                title: "Scene Voice · KittenTTS Nano".into(),
                kind: PackKind::Tts,
                version: "0.8.0".into(),
                size_bytes: 21 * 1024 * 1024,
                spdx_license: "Apache-2.0".into(),
                description: "Ultra-light int8 English ONNX fallback voice pack for modest CPUs.".into(),
                license_fence: "English only; avoids GPL-3.0 phonemizer.".into(),
                sha256_prefix: "manifest-verified".into(),
                installed: false,
                disk_bytes: 0,
                capabilities: vec!["tts_scene".into()],
            },
        ]
    }
}

// --- Sync State ---

#[derive(Clone)]
struct SyncState {
    enabled: Arc<Mutex<bool>>,
    connected: Arc<Mutex<bool>>,
    repo: Arc<Mutex<Option<String>>>,
    last_synced: Arc<Mutex<Option<String>>>,
    pending_commits: Arc<Mutex<u32>>,
    backend: Arc<Mutex<String>>, // "local_only" | "github_private"
}

impl SyncState {
    fn new() -> Self {
        Self {
            enabled: Arc::new(Mutex::new(false)),
            connected: Arc::new(Mutex::new(false)),
            repo: Arc::new(Mutex::new(None)),
            last_synced: Arc::new(Mutex::new(None)),
            pending_commits: Arc::new(Mutex::new(0)),
            backend: Arc::new(Mutex::new("local_only".into())),
        }
    }
}

// --- TTS State ---

#[derive(Clone)]
struct TtsState {
    streaming: Arc<Mutex<bool>>,
    pcm_tx: broadcast::Sender<TtsChunkEvent>,
}

impl TtsState {
    fn new() -> Self {
        let (tx, _rx) = broadcast::channel(32);
        Self {
            streaming: Arc::new(Mutex::new(false)),
            pcm_tx: tx,
        }
    }
}

// --- App State ---

struct AppState {
    vault: VaultState,
    packs: PackState,
    sync: SyncState,
    tts: TtsState,
    lifecycle_tx: broadcast::Sender<LifecyclePayload>,
    insets_tx: broadcast::Sender<SystemInsets>,
    back_pressed_tx: broadcast::Sender<()>,
    hardware_info: Arc<Mutex<Option<NativeHardwareInfo>>>,
}

// --- Tauri Commands ---

#[command]
async fn get_system_insets() -> Result<SystemInsets, String> {
    // On Android, this would query WindowInsetsCompat.
    // Stub returns zeros; Antigravity implements Phase B.
    Ok(SystemInsets {
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
        ime_bottom: 0,
        nav_mode: "unknown".into(),
    })
}

#[command]
async fn app_exit_allowed() -> Result<(), String> {
    // Signal to Android that app can exit (back pressed handling)
    Ok(())
}

#[command]
async fn set_keep_screen_on(enabled: bool, app: AppHandle) -> Result<(), String> {
    // On Android: WindowCompat.setDecorFitsSystemWindows + FLAG_KEEP_SCREEN_ON
    // Stub; Antigravity implements Phase B.
    #[cfg(target_os = "android")]
    {
        let _ = enabled;
        let _ = app;
    }
    Ok(())
}

#[command]
async fn haptic_impact(kind: HapticKind) -> Result<(), String> {
    let haptic_kind = match kind {
        HapticKind::Selection => HapticFeedbackKind::Selection,
        HapticKind::Light => HapticFeedbackKind::Light,
        HapticKind::Medium => HapticFeedbackKind::Medium,
        HapticKind::Heavy => HapticFeedbackKind::Heavy,
        HapticKind::Success => HapticFeedbackKind::Success,
        HapticKind::Warning => HapticFeedbackKind::Warning,
    };
    // tauri-plugin-haptics handles platform differences
    // This is a stub; actual invocation would use the plugin's API
    let _ = haptic_kind;
    Ok(())
}

#[command]
async fn vault_set(key: String, secret: String, state: State<'_, AppState>) -> Result<bool, String> {
    let clean_key = key.trim();
    if clean_key.is_empty() || secret.is_empty() {
        return Ok(false);
    }
    #[cfg(not(target_os = "android"))]
    {
        // Desktop: encrypt with stronghold (stubbed)
        let cipher = Aes256Gcm::new_from_slice(&[0u8; 32]).map_err(|e| e.to_string())?;
        let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
        let ciphertext = cipher.encrypt(&nonce, secret.as_bytes())
            .map_err(|e| e.to_string())?;
        let mut data = nonce.to_vec();
        data.extend(ciphertext);
        state.vault.store.lock().unwrap().insert(clean_key.into(), data);
    }
    #[cfg(target_os = "android")]
    {
        // Android: AndroidKeyStore-backed encryption (Phase B)
        // Stub: store plaintext presence only for scaffold
        state.vault.store.lock().unwrap().insert(clean_key.into(), secret.into_bytes());
    }
    Ok(true)
}

#[command]
async fn vault_has(key: String, state: State<'_, AppState>) -> Result<bool, String> {
    let clean_key = key.trim();
    if clean_key.is_empty() {
        return Ok(false);
    }
    Ok(state.vault.store.lock().unwrap().contains_key(clean_key))
}

#[command]
async fn vault_delete(key: String, state: State<'_, AppState>) -> Result<(), String> {
    let clean_key = key.trim();
    if clean_key.is_empty() {
        return Ok(());
    }
    state.vault.store.lock().unwrap().remove(clean_key);
    Ok(())
}

#[command]
async fn http_probe_endpoint(url: String) -> Result<serde_json::Value, String> {
    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    let status = resp.status().as_u16();
    let text = resp.text().await.unwrap_or_default();
    Ok(serde_json::json!({
        "url": url,
        "status": status,
        "ok": status < 400,
        "body_preview": text.chars().take(500).collect::<String>()
    }))
}

#[command]
async fn sse_open(url: String, app: AppHandle) -> Result<String, String> {
    let client = Client::builder()
        .timeout(std::time::Duration::from_secs(300))
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("SSE connect failed: {}", resp.status()));
    }
    let stream = resp.bytes_stream().eventsource();
    let channel_id = uuid::Uuid::new_v4().to_string();
    let channel_id_clone = channel_id.clone();
    tauri::async_runtime::spawn(async move {
        use futures_util::StreamExt;
        let mut stream = stream;
        while let Some(event) = stream.next().await {
            match event {
                Ok(ev) => {
                    if let Some(data) = ev.data {
                        let _ = app.emit(&format!("zylo://sse-{}", channel_id_clone), data);
                    }
                }
                Err(e) => {
                    let _ = app.emit(&format!("zylo://sse-{}", channel_id_clone), format!("error: {}", e));
                    break;
                }
            }
        }
    });
    Ok(channel_id)
}

#[command]
async fn sse_abort(channel_id: String, app: AppHandle) -> Result<(), String> {
    // In a real implementation, we'd track the spawned task and abort it.
    // Stub: emit a close event so frontend can clean up.
    let _ = app.emit(&format!("zylo://sse-{}", channel_id), "aborted");
    Ok(())
}

#[command]
async fn store_get(key: String, app: AppHandle) -> Result<Option<String>, String> {
    let path = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("store").join(key);
    if path.exists() {
        let content = tokio::fs::read_to_string(path).await.map_err(|e| e.to_string())?;
        Ok(Some(content))
    } else {
        Ok(None)
    }
}

#[command]
async fn store_put(key: String, value: String, app: AppHandle) -> Result<(), String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("store");
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let path = dir.join(key);
    tokio::fs::write(path, value).await.map_err(|e| e.to_string())?;
    Ok(())
}

#[command]
async fn store_list(app: AppHandle) -> Result<Vec<String>, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("store");
    if !dir.exists() {
        return Ok(vec![]);
    }
    let mut entries = Vec::new();
    let mut read_dir = tokio::fs::read_dir(dir).await.map_err(|e| e.to_string())?;
    while let Some(entry) = read_dir.next_entry().await.map_err(|e| e.to_string())? {
        if let Some(name) = entry.file_name().to_str() {
            entries.push(name.to_string());
        }
    }
    Ok(entries)
}

#[command]
async fn snapshot_save(name: String, data: String, app: AppHandle) -> Result<(), String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("snapshots");
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let path = dir.join(format!("{}.json", name));
    tokio::fs::write(path, data).await.map_err(|e| e.to_string())?;
    Ok(())
}

#[command]
async fn snapshot_restore(name: String, app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("snapshots");
    let path = dir.join(format!("{}.json", name));
    let content = tokio::fs::read_to_string(path).await.map_err(|e| e.to_string())?;
    Ok(content)
}

#[command]
async fn hardware_probe(state: State<'_, AppState>) -> Result<NativeHardwareInfo, String> {
    probe_hardware(state).await
}

#[command]
async fn probe_hardware(state: State<'_, AppState>) -> Result<NativeHardwareInfo, String> {
    if let Some(info) = state.hardware_info.lock().unwrap().clone() {
        return Ok(info);
    }
    // Stub hardware info; Antigravity implements Phase B with real probes.
    let info = NativeHardwareInfo {
        source: "tauri".into(),
        soc: "Unknown SoC".into(),
        ram_bytes: None,
        avail_storage_bytes: None,
        battery_pct: None,
        charging: None,
        thermal: ThermalLevel::Nominal,
        graphics_backend: "webgl2".into(),
    };
    *state.hardware_info.lock().unwrap() = Some(info.clone());
    Ok(info)
}

// --- Pack Commands (M3 Empty-State Stubs) ---

#[command]
async fn packs_list(state: State<'_, AppState>) -> Result<Vec<PackCatalogEntry>, String> {
    Ok(state.packs.catalog.lock().unwrap().clone())
}

#[command]
async fn packs_install(pack_id: String, state: State<'_, AppState>) -> Result<(), String> {
    // M3 stub: no actual download/install
    let mut catalog = state.packs.catalog.lock().unwrap();
    if let Some(entry) = catalog.iter_mut().find(|e| e.id == pack_id) {
        entry.installed = true;
        entry.disk_bytes = entry.size_bytes;
        let _ = state.packs.progress_tx.send(PackProgressEvent {
            pack_id: pack_id.clone(),
            downloaded_bytes: entry.size_bytes,
            total_bytes: entry.size_bytes,
            stage: PackProgressStage::Ready,
            message: Some("M3 stub: pack marked installed".into()),
        });
        Ok(())
    } else {
        Err("Pack not found".into())
    }
}

#[command]
async fn packs_remove(pack_id: String, state: State<'_, AppState>) -> Result<(), String> {
    let mut catalog = state.packs.catalog.lock().unwrap();
    if let Some(entry) = catalog.iter_mut().find(|e| e.id == pack_id) {
        entry.installed = false;
        entry.disk_bytes = 0;
        Ok(())
    } else {
        Err("Pack not found".into())
    }
}

// --- TTS Commands (M3 Empty-State Stubs) ---

#[command]
async fn tts_stream_scene(speaker_id: String, voice_id: String, text: String, state: State<'_, AppState>) -> Result<(), String> {
    *state.tts.streaming.lock().unwrap() = true;
    // M3 stub: emit fake PCM chunks then stop
    let sample_rate = 24000u32;
    let chunk_text = text.chars().collect::<Vec<_>>().chunks(50).map(|c| c.iter().collect::<String>()).collect::<Vec<_>>();
    for (i, chunk) in chunk_text.iter().enumerate() {
        if !*state.tts.streaming.lock().unwrap() { break; }
        let fake_pcm = vec![0u8; 480]; // 20ms @ 24kHz mono
        let _ = state.tts.pcm_tx.send(TtsChunkEvent {
            speaker_id: speaker_id.clone(),
            sample_rate,
            pcm_base64: base64::engine::general_purpose::STANDARD.encode(&fake_pcm),
            done: i == chunk_text.len() - 1,
        });
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    *state.tts.streaming.lock().unwrap() = false;
    Ok(())
}

#[command]
async fn tts_stop(state: State<'_, AppState>) -> Result<(), String> {
    *state.tts.streaming.lock().unwrap() = false;
    Ok(())
}

// --- Sync Commands (M3 Empty-State Stubs) ---

#[command]
async fn sync_status(state: State<'_, AppState>) -> Result<SyncStatusSnapshot, String> {
    Ok(SyncStatusSnapshot {
        enabled: *state.sync.enabled.lock().unwrap(),
        connected: *state.sync.connected.lock().unwrap(),
        repo: state.sync.repo.lock().unwrap().clone(),
        last_synced_at: state.sync.last_synced.lock().unwrap().clone(),
        pending_commits: *state.sync.pending_commits.lock().unwrap(),
        backend_type: state.sync.backend.lock().unwrap().clone(),
    })
}

#[command]
async fn sync_github_device_start() -> Result<GithubDeviceChallenge, String> {
    // M3 stub: return unsupported
    Ok(GithubDeviceChallenge {
        user_code: "".into(),
        verification_uri: "https://github.com/login/device".into(),
        expires_in_sec: 900,
        supported: false,
    })
}

#[command]
async fn sync_push_now(state: State<'_, AppState>) -> Result<(), String> {
    if !*state.sync.enabled.lock().unwrap() {
        return Err("Sync not enabled".into());
    }
    // M3 stub: no-op
    Ok(())
}

// --- Event Emission Helpers ---

async fn emit_lifecycle(app: &AppHandle, payload: LifecyclePayload) {
    let _ = app.emit("zylo://lifecycle", payload);
}

async fn emit_insets(app: &AppHandle, insets: SystemInsets) {
    let _ = app.emit("zylo://insets", insets);
}

async fn emit_back_pressed(app: &AppHandle) {
    let _ = app.emit("zylo://back-pressed", ());
}

// --- Tauri App Setup ---

pub fn build_app<R: Runtime>() -> tauri::Builder<R> {
    tauri::Builder::default()
        .plugin(tauri_plugin_haptics::init())
        .manage(AppState {
            vault: VaultState::new(),
            packs: PackState::new(),
            sync: SyncState::new(),
            tts: TtsState::new(),
            lifecycle_tx: broadcast::channel(32).0,
            insets_tx: broadcast::channel(32).0,
            back_pressed_tx: broadcast::channel(32).0,
            hardware_info: Arc::new(Mutex::new(None)),
        })
        .invoke_handler(tauri::generate_handler![
            get_system_insets,
            app_exit_allowed,
            set_keep_screen_on,
            haptic_impact,
            vault_set,
            vault_has,
            vault_delete,
            http_probe_endpoint,
            sse_open,
            sse_abort,
            store_get,
            store_put,
            store_list,
            snapshot_save,
            snapshot_restore,
            hardware_probe,
            probe_hardware,
            packs_list,
            packs_install,
            packs_remove,
            tts_stream_scene,
            tts_stop,
            sync_status,
            sync_github_device_start,
            sync_push_now,
        ])
        .setup(|app| {
            // Emit initial lifecycle event
            let app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                emit_lifecycle(&app_handle, LifecyclePayload {
                    state: AppLifecyclePhase::Foreground,
                    thermal: Some(ThermalLevel::Nominal),
                    low_power: Some(false),
                }).await;
            });
            Ok(())
        })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    build_app().run(tauri::generate_context!())
        .expect("error while running tauri application");
}