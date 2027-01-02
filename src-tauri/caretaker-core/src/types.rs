use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SystemInsets {
    pub top: i32,
    pub bottom: i32,
    pub left: i32,
    pub right: i32,
    pub ime_bottom: i32,
    pub nav_mode: String, // "gesture" | "buttons" | "unknown"
}

impl Default for SystemInsets {
    fn default() -> Self {
        Self {
            top: 0,
            bottom: 0,
            left: 0,
            right: 0,
            ime_bottom: 0,
            nav_mode: "unknown".into(),
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MotionTiltPayload {
    /// Clamped low-pass damped roll tilt in `[-1.0, 1.0]`.
    pub gx: f32,
    /// Clamped low-pass damped pitch tilt in `[-1.0, 1.0]`.
    pub gy: f32,
    /// `"game_rotation_vector"` | `"accelerometer"` | `"none"`.
    pub sensor: String,
    pub timestamp_ms: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AppLifecyclePhase {
    Foreground,
    Paused,
    Stopped,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ThermalLevel {
    Nominal,
    Fair,
    Serious,
    Critical,
    Unknown,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LifecyclePayload {
    pub state: AppLifecyclePhase,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thermal: Option<ThermalLevel>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub low_power: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NativeHardwareInfo {
    pub source: String, // "tauri" | "web"
    pub soc: String,
    pub api_level: Option<u32>,
    pub ram_bytes: Option<u64>,
    pub avail_storage_bytes: Option<u64>,
    pub battery_pct: Option<u8>,
    pub charging: Option<bool>,
    pub thermal: ThermalLevel,
    pub graphics_backend: String,
    pub vulkan_supported: Option<bool>,
    pub gles_version: Option<String>,
    pub low_power: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum HapticKind {
    Selection,
    Light,
    Medium,
    Heavy,
    Success,
    Warning,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PackKind {
    Archivist,
    Tts,
    Stage3d,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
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

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PackProgressStage {
    Downloading,
    Verifying,
    Ready,
    Error,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PackProgressEvent {
    pub pack_id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub stage: PackProgressStage,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatusSnapshot {
    pub enabled: bool,
    pub connected: bool,
    pub repo: Option<String>,
    pub last_synced_at: Option<String>,
    pub pending_commits: u32,
    pub backend: String, // "local_only" | "github_private"
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct GithubDeviceChallenge {
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in_sec: u32,
    pub supported: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TtsChunkEvent {
    pub speaker_id: String,
    pub sample_rate: u32,
    pub pcm_base64: String,
    pub done: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HttpProbeRequest {
    pub url: String,
    #[serde(default)]
    pub vault_key_ref: Option<String>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
    #[serde(default)]
    pub headers: HashMap<String, String>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HttpProbeResponse {
    pub url: String,
    pub status: u16,
    pub ok: bool,
    pub is_loopback: bool,
    pub rate_limited: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_ms: Option<u64>,
    pub body_preview: String,
    pub elapsed_ms: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SseOpenRequest {
    pub url: String,
    #[serde(default = "default_post")]
    pub method: String,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    #[serde(default)]
    pub vault_key_ref: Option<String>,
    #[serde(default)]
    pub runtime: Option<String>,
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

fn default_post() -> String {
    "POST".into()
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SseChunkEvent {
    pub stream_id: String,
    pub seq: u64,
    /// `"data"` | `"done"` | `"error"` | `"aborted"` | `"rate_limited"`
    pub kind: String,
    pub data: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_ms: Option<u64>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointMeta {
    pub name: String,
    pub bytes: u64,
    pub checksum_fnv64: String,
    pub created_at_ms: u64,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LeakGuardVerdict {
    pub allowed: bool,
    pub reason: Option<String>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StoreLockStatus {
    pub mode: String, // "shared_lock_ready" | "export_import_only"
    pub lock_supported: bool,
    pub detail: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ModelRecommendation {
    pub id: String,
    pub label: String,
    pub runtime: String,
    pub tier: String, // "standard" | "permissive"
    pub approx_ram_gb: f32,
    pub default_thinking: bool,
    pub notes: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RecommenderReport {
    pub ram_gb: Option<f32>,
    pub mobile_4b_thinking_default: bool,
    pub preferred_litert_min_version: String,
    pub latch_warning: Option<String>,
    pub recommendations: Vec<ModelRecommendation>,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SamplerProbeResult {
    pub compliant: bool,
    pub requires_session_recreate: bool,
    pub issues: Vec<String>,
    pub note: String,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GraphicsProbeResult {
    pub recommended_backend: String, // "webgl2" | "canvas2d" | "plain_text"
    pub vulkan_supported: bool,
    pub gles_major: u32,
    pub angle_hint: bool,
    pub reason: String,
}

pub fn default_pack_catalog() -> Vec<PackCatalogEntry> {
    vec![
        PackCatalogEntry {
            id: "pack_archivist_needle3".into(),
            title: "Local Archivist".into(),
            kind: PackKind::Archivist,
            version: "1.0.0".into(),
            size_bytes: 44 * 1024 * 1024,
            spdx_license: "Apache-2.0".into(),
            description: "Grammar-constrained extraction, archive notes, and local embeddings via Needle 3.".into(),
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
            description: "165 built-in English voices with 80 ms frame streaming for playback.".into(),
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
