//! Zylo Eye — Tauri v2 Native Bridge (Android + Desktop)
//!
//! Matches `apps/eye/src/native/bridge.ts` command surface exactly (camelCase JSON).
//! Rust moves bytes, holds OS handles, senses hardware, and guards secrets.
//! Never parses narrative semantics or touches the frozen core.

mod native_plugin;
mod packs;

use native_plugin::{
    desktop_fallback_hardware, SafPickResult, VaultStatusInfo, ZyloNativeExt,
};
use packs::{ActiveEngineSlot, NeedleTelemetryGuard};
use std::sync::{Arc, Mutex};
use tauri::{command, AppHandle, Emitter, Manager, State};
use tauri_plugin_haptics::{HapticsExt, ImpactFeedbackStyle, NotificationFeedbackType};
use zylo_caretaker_core::{
    build_portable_pcm_skill_markdown, classify_wiki_host, evaluate_sampler_divergence_probe,
    execute_http_probe, fetch_wiki_extract, poll_device_flow_once, push_files_to_private_repo,
    recommend_models, scan_text_for_secrets, select_graphics_backend, spawn_sse_stream,
    start_device_flow, suggest_wiki_cadence, validate_indexable_text, AppLifecyclePhase,
    CheckpointMeta, DeviceFlowPollOutcome, DeviceFlowStart, GithubDeviceChallenge,
    GraphicsProbeResult, HapticKind, HttpProbeRequest, HttpProbeResponse, LanBroadcastStatus,
    LanBroadcaster, LeakGuardVerdict, LifecyclePayload, LocalCaretakerStore, MemoryEncryptedVault,
    NativeHardwareInfo, PackCatalogEntry, PackKind, PackManager, RecommenderReport,
    RepoPushSummary, SafStagedFilePayload, SafStagingReader, SamplerProbeResult, SseChunkEvent,
    SseOpenRequest, SseRegistry, StoreLockStatus, SyncStatusSnapshot, SystemInsets, ThermalLevel,
    WikiCadenceHint, WikiFetchResult, DEFAULT_GITHUB_API_BASE, DEFAULT_GITHUB_WEB_BASE,
    DEFAULT_SYNC_REPO_NAME, GITHUB_TOKEN_VAULT_KEY,
};

struct AppState {
    vault_fallback: MemoryEncryptedVault,
    sse: SseRegistry,
    engine_slot: ActiveEngineSlot,
    lan: LanBroadcaster,
    gh_client_id: Mutex<Option<String>>,
    gh_pending: Mutex<Option<DeviceFlowStart>>,
    gh_repo: Mutex<String>,
    gh_last_synced: Mutex<Option<String>>,
}

fn resolve_store(app: &AppHandle) -> Result<LocalCaretakerStore, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("DATA_DIR_UNAVAILABLE: {e}"))?;
    Ok(LocalCaretakerStore::new(dir))
}

fn resolve_packs(app: &AppHandle) -> Result<PackManager, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("DATA_DIR_UNAVAILABLE: {e}"))?;
    Ok(PackManager::new(dir))
}

fn resolve_saf_reader(app: &AppHandle) -> Result<SafStagingReader, String> {
    let files_dir = if let Some(p) = app.zylo_native().get_files_dir() {
        p
    } else {
        app.path()
            .app_local_data_dir()
            .map_err(|e| format!("DATA_DIR_UNAVAILABLE: {e}"))?
    };
    Ok(SafStagingReader::new(files_dir))
}

fn read_secret_internal(app: &AppHandle, state: &AppState, key_ref: Option<&str>) -> Option<String> {
    let name = key_ref?.trim();
    if name.is_empty() {
        return None;
    }
    if let Ok(Some(secret)) = app.zylo_native().vault_get_internal(name) {
        if !secret.is_empty() {
            return Some(secret);
        }
    }
    state.vault_fallback.get_internal(name).ok().flatten()
}

fn write_secret_internal(
    app: &AppHandle,
    state: &AppState,
    key: &str,
    secret: &str,
) -> Result<bool, String> {
    if let Some(ok) = app.zylo_native().vault_set(key, secret)? {
        return Ok(ok);
    }
    state.vault_fallback.set(key, secret)
}

fn has_secret_internal(app: &AppHandle, state: &AppState, key: &str) -> bool {
    if let Ok(Some(has)) = app.zylo_native().vault_has(key) {
        return has;
    }
    state.vault_fallback.has(key)
}

fn delete_secret_internal(app: &AppHandle, state: &AppState, key: &str) -> Result<(), String> {
    if app.zylo_native().vault_delete(key)? {
        return Ok(());
    }
    state.vault_fallback.delete(key)
}

fn resolve_gh_client_id(state: &AppState) -> Option<String> {
    if let Ok(guard) = state.gh_client_id.lock() {
        if let Some(id) = guard.as_ref().filter(|s| !s.trim().is_empty()) {
            return Some(id.trim().to_string());
        }
    }
    option_env!("ZYLO_GITHUB_CLIENT_ID")
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

// --- Insets, Back, Lifecycle, Motion, Haptics, Notifications ---

#[command]
async fn get_system_insets(app: AppHandle) -> Result<SystemInsets, String> {
    app.zylo_native().get_system_insets()
}

#[command]
async fn app_exit_allowed(app: AppHandle) -> Result<(), String> {
    app.zylo_native().app_exit_allowed()
}

#[command]
async fn set_keep_screen_on(enabled: bool, app: AppHandle) -> Result<(), String> {
    app.zylo_native().set_keep_screen_on(enabled)
}

#[command]
async fn set_motion_tilt_enabled(enabled: bool, app: AppHandle) -> Result<(), String> {
    app.zylo_native().set_motion_tilt_enabled(enabled)
}

#[command]
async fn recenter_motion(app: AppHandle) -> Result<bool, String> {
    app.zylo_native().recenter_motion()
}

#[command]
async fn post_observer_notification(
    title: String,
    text: String,
    app: AppHandle,
) -> Result<bool, String> {
    Ok(app.zylo_native().post_observer_notification(&title, &text))
}

#[command]
async fn open_external_url(url: String, app: AppHandle) -> Result<bool, String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("https://") {
        return Ok(false);
    }
    Ok(app.zylo_native().open_external_url(trimmed))
}

#[command]
async fn haptic_impact(kind: HapticKind, app: AppHandle) -> Result<(), String> {
    if app.zylo_native().haptic_calibrated(&kind) {
        return Ok(());
    }
    let res = match kind {
        HapticKind::Selection => app.haptics().selection_feedback(),
        HapticKind::Light => app.haptics().impact_feedback(ImpactFeedbackStyle::Light),
        HapticKind::Medium => app.haptics().impact_feedback(ImpactFeedbackStyle::Medium),
        HapticKind::Heavy => app.haptics().impact_feedback(ImpactFeedbackStyle::Heavy),
        HapticKind::Success => app
            .haptics()
            .notification_feedback(NotificationFeedbackType::Success),
        HapticKind::Warning => app
            .haptics()
            .notification_feedback(NotificationFeedbackType::Warning),
    };
    let _ = res;
    Ok(())
}

// --- Keystore / Encrypted Vault (Write-Only From JS) ---

#[command]
async fn vault_set(
    key: String,
    secret: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    write_secret_internal(&app, &state, &key, &secret)
}

#[command]
async fn vault_has(
    key: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    Ok(has_secret_internal(&app, &state, &key))
}

#[command]
async fn vault_delete(
    key: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    delete_secret_internal(&app, &state, &key)
}

#[command]
async fn vault_status(app: AppHandle) -> Result<VaultStatusInfo, String> {
    if let Some(info) = app.zylo_native().vault_status() {
        return Ok(info);
    }
    Ok(VaultStatusInfo {
        scheme: "memory_aes256_gcm".into(),
        security_level: "software".into(),
        strong_box_backed: false,
        available: true,
    })
}

// --- CORS-Free HTTP / SSE (T6 Route Timeouts + FGS Wake-Lock + Replay Buffer) ---

#[command]
async fn http_probe_endpoint(
    req: HttpProbeRequest,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<HttpProbeResponse, String> {
    let secret = read_secret_internal(&app, &state, req.vault_key_ref.as_deref());
    execute_http_probe(req, secret).await
}

#[command]
async fn sse_open(
    req: SseOpenRequest,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let secret = read_secret_internal(&app, &state, req.vault_key_ref.as_deref());
    let app_emit = app.clone();
    let app_done = app.clone();
    let active_tracker = Arc::new(state.sse.clone());
    app.zylo_native()
        .start_foreground_stream("Zylo active stream", "Receiving response on device.");

    let emit_res = spawn_sse_stream(req, secret, state.sse.clone(), move |chunk: SseChunkEvent| {
        let is_terminal = matches!(
            chunk.kind.as_str(),
            "done" | "error" | "aborted" | "rate_limited"
        );
        let _ = app_emit.emit("zylo://sse-chunk", &chunk);
        if is_terminal && active_tracker.active_count() <= 1 {
            app_done.zylo_native().stop_foreground_stream();
        }
    })
    .await;

    if emit_res.is_err() && state.sse.active_count() == 0 {
        app.zylo_native().stop_foreground_stream();
    }
    emit_res
}

#[command]
async fn sse_replay(
    stream_id: String,
    after_seq: u64,
    state: State<'_, AppState>,
) -> Result<Vec<SseChunkEvent>, String> {
    Ok(state.sse.replay_since(&stream_id, after_seq))
}

#[command]
async fn sse_abort(
    stream_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let aborted = state.sse.abort(&stream_id);
    let ev = SseChunkEvent {
        stream_id,
        seq: 0,
        kind: "aborted".into(),
        data: "aborted".into(),
        retry_after_ms: None,
    };
    let _ = app.emit("zylo://sse-chunk", ev);
    if state.sse.active_count() == 0 {
        app.zylo_native().stop_foreground_stream();
    }
    Ok(aborted)
}

// --- Atomic TauriPcmStore + CoW Checkpoints + T1 Lock + Leak Guard ---

#[command]
async fn store_get(key: String, app: AppHandle) -> Result<Option<String>, String> {
    resolve_store(&app)?.get(&key).await
}

#[command]
async fn store_put(key: String, value: String, app: AppHandle) -> Result<(), String> {
    resolve_store(&app)?.put(&key, &value).await
}

#[command]
async fn store_list(app: AppHandle) -> Result<Vec<String>, String> {
    resolve_store(&app)?.list().await
}

#[command]
async fn snapshot_save(
    name: String,
    data: String,
    app: AppHandle,
) -> Result<CheckpointMeta, String> {
    resolve_store(&app)?.save_checkpoint(&name, &data).await
}

#[command]
async fn snapshot_restore(name: String, app: AppHandle) -> Result<String, String> {
    resolve_store(&app)?.restore_checkpoint(&name).await
}

#[command]
async fn snapshot_list(app: AppHandle) -> Result<Vec<CheckpointMeta>, String> {
    resolve_store(&app)?.list_checkpoints().await
}

#[command]
async fn check_lock_status(app: AppHandle) -> Result<StoreLockStatus, String> {
    Ok(resolve_store(&app)?.probe_shared_lock(None).await)
}

#[command]
async fn validate_index_text(text: String) -> Result<LeakGuardVerdict, String> {
    Ok(validate_indexable_text(&text))
}

// --- Hardware Probe, Model Recommender, Sampler Check, Graphics Selector ---

#[command]
async fn hardware_probe(app: AppHandle) -> Result<NativeHardwareInfo, String> {
    probe_hardware(app).await
}

#[command]
async fn probe_hardware(app: AppHandle) -> Result<NativeHardwareInfo, String> {
    if let Some(info) = app.zylo_native().probe_hardware()? {
        return Ok(info);
    }
    Ok(desktop_fallback_hardware())
}

#[command]
async fn recommend_local_models(
    litert_version: Option<String>,
    allow_permissive_catalog: Option<bool>,
    app: AppHandle,
) -> Result<RecommenderReport, String> {
    let hw = probe_hardware(app).await?;
    Ok(recommend_models(
        &hw,
        litert_version.as_deref(),
        allow_permissive_catalog.unwrap_or(false),
    ))
}

#[command]
async fn probe_sampler_divergence(
    top_k: Option<i64>,
    temperature: Option<f64>,
    seed: Option<i64>,
    max_completion_tokens: Option<i64>,
    litert_version: Option<String>,
) -> Result<SamplerProbeResult, String> {
    Ok(evaluate_sampler_divergence_probe(
        top_k,
        temperature,
        seed,
        max_completion_tokens,
        litert_version.as_deref(),
    ))
}

#[command]
async fn probe_graphics_backend(
    webgl2_available: bool,
    angle_hint: Option<bool>,
    app: AppHandle,
) -> Result<GraphicsProbeResult, String> {
    let hw = probe_hardware(app).await?;
    let gles_major = hw
        .gles_version
        .as_deref()
        .and_then(|s| s.split('.').next())
        .and_then(|n| n.parse::<u32>().ok())
        .unwrap_or(3);
    Ok(select_graphics_backend(
        hw.vulkan_supported.unwrap_or(false),
        gles_major,
        hw.ram_bytes,
        webgl2_available,
        angle_hint.unwrap_or(false),
    ))
}

// --- M3 DLC Packs Manager (Empty App, Real Disk Scan, SHA-256 Verified Install) ---

#[command]
async fn packs_list(app: AppHandle) -> Result<Vec<PackCatalogEntry>, String> {
    Ok(resolve_packs(&app)?.list())
}

#[command]
async fn packs_install(
    pack_id: String,
    source_url: Option<String>,
    expected_sha256: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<PackCatalogEntry, String> {
    let mgr = resolve_packs(&app)?;
    let entry = mgr
        .list()
        .into_iter()
        .find(|p| p.id == pack_id)
        .ok_or_else(|| format!("PACK_UNKNOWN: {pack_id}"))?;
    let url = source_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "MANIFEST_URL_REQUIRED: provide a pinned HTTPS release URL and 64-character SHA-256 digest.".to_string()
        })?;
    let sha = expected_sha256
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            "SHA256_REQUIRED: pack installation refuses unverified payloads.".to_string()
        })?;

    let app_emit = app.clone();
    mgr.install_verified_url(
        &entry.id,
        &entry.version,
        url,
        sha,
        state.engine_slot.as_hook(),
        move |ev| {
            let _ = app_emit.emit("zylo://pack-progress", &ev);
        },
    )
    .await
}

#[command]
async fn packs_remove(
    pack_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    resolve_packs(&app)?
        .remove(&pack_id, state.engine_slot.as_hook())
        .await
}

#[command]
async fn engine_hook_status(state: State<'_, AppState>) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "hookId": state.engine_slot.id(),
        "localInferenceBundled": cfg!(target_os = "android"),
        "panvkBundled": false,
        "needleTelemetryEnv": NeedleTelemetryGuard::enforced_env_pairs(),
    }))
}

// --- Built-In Native LiteRT-LM 0.21.0 Local AI Runtime ---

#[command]
async fn litert_status(app: AppHandle) -> Result<serde_json::Value, String> {
    Ok(app.zylo_native().litert_status())
}

#[command]
async fn litert_list_models(app: AppHandle) -> Result<serde_json::Value, String> {
    Ok(app.zylo_native().litert_list_models())
}

#[command]
async fn litert_pick_model(app: AppHandle) -> Result<serde_json::Value, String> {
    app.zylo_native().litert_pick_model()
}

#[command]
async fn litert_cancel_import(app: AppHandle) -> Result<(), String> {
    app.zylo_native().litert_cancel_import();
    Ok(())
}

#[command]
async fn litert_load_model(
    model_path: String,
    backend: Option<String>,
    max_num_tokens: Option<u32>,
    app: AppHandle,
) -> Result<serde_json::Value, String> {
    app.zylo_native().litert_load_model(
        &model_path,
        backend.as_deref().unwrap_or("gpu"),
        max_num_tokens.unwrap_or(4096),
    )
}

#[command]
async fn litert_unload_model(app: AppHandle) -> Result<(), String> {
    app.zylo_native().litert_unload_model()
}

#[command]
async fn litert_delete_model(file_name: String, app: AppHandle) -> Result<bool, String> {
    app.zylo_native().litert_delete_model(&file_name)
}

#[allow(clippy::too_many_arguments)]
#[command]
async fn litert_generate_stream(
    system_prompt: Option<String>,
    user_prompt: String,
    temperature: Option<f64>,
    top_k: Option<i32>,
    seed: Option<i32>,
    max_output_tokens: Option<i32>,
    enable_thinking: Option<bool>,
    app: AppHandle,
) -> Result<String, String> {
    let stream_id = format!("litert_{}", uuid::Uuid::new_v4().simple());
    app.zylo_native()
        .start_foreground_stream("Zylo local model", "Generating on device.");
    let res = app.zylo_native().litert_generate_stream(
        &stream_id,
        system_prompt.as_deref().unwrap_or(""),
        &user_prompt,
        temperature.unwrap_or(0.7),
        top_k.unwrap_or(40),
        seed.unwrap_or(42),
        max_output_tokens.unwrap_or(1024),
        enable_thinking.unwrap_or(false),
    );
    if res.is_err() {
        app.zylo_native().stop_foreground_stream();
    }
    res
}

#[command]
async fn litert_cancel_stream(stream_id: String, app: AppHandle) -> Result<bool, String> {
    let ok = app.zylo_native().litert_cancel_stream(&stream_id);
    app.zylo_native().stop_foreground_stream();
    Ok(ok)
}

#[command]
async fn litert_download_model(
    source_url: String,
    file_name: Option<String>,
    expected_sha256: Option<String>,
    app: AppHandle,
) -> Result<serde_json::Value, String> {
    let base_dir = if let Some(p) = app.zylo_native().get_files_dir() {
        p
    } else {
        app.path()
            .app_local_data_dir()
            .map_err(|e| format!("DATA_DIR_UNAVAILABLE: {e}"))?
    };
    let app_emit = app.clone();
    zylo_caretaker_core::download_model_file(
        base_dir.join("models"),
        &source_url,
        file_name.as_deref(),
        expected_sha256.as_deref(),
        move |ev| {
            let _ = app_emit.emit("zylo://litert-progress", ev);
        },
    )
    .await
}

#[command]
async fn tts_stream_scene(
    _speaker_id: String,
    _voice_id: String,
    _text: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let installed_tts = resolve_packs(&app)?
        .list()
        .into_iter()
        .find(|p| p.kind == PackKind::Tts && p.installed);
    match installed_tts {
        Some(pack) if state.engine_slot.is_loaded(&pack.id) => Err(
            "Audio streaming bridge is loaded but PCM decoding is awaiting runtime activation."
                .into(),
        ),
        Some(pack) => Err(format!(
            "{} is verified on disk, but no native audio inference hook is bundled in this APK.",
            pack.title
        )),
        None => Err("No local voice pack installed. Install Phonon 31M EN or KittenTTS Nano in Packs.".into()),
    }
}

#[command]
async fn tts_stop() -> Result<(), String> {
    Ok(())
}

// --- M3 Optional GitHub-Only OAuth Device Flow + Private-Repo Sync + SKILL.md Export ---

#[command]
async fn sync_status(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<SyncStatusSnapshot, String> {
    let connected = has_secret_internal(&app, &state, GITHUB_TOKEN_VAULT_KEY);
    let repo = state
        .gh_repo
        .lock()
        .ok()
        .map(|g| g.clone())
        .filter(|s| !s.is_empty());
    let last_synced_at = state.gh_last_synced.lock().ok().and_then(|g| g.clone());
    Ok(SyncStatusSnapshot {
        enabled: connected,
        connected,
        repo,
        last_synced_at,
        pending_commits: 0,
        backend: if connected {
            "github_private".into()
        } else {
            "local_only".into()
        },
    })
}

#[command]
async fn sync_github_configure(
    client_id: String,
    repo_name: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let clean_id = client_id.trim();
    if clean_id.is_empty() {
        return Err("CLIENT_ID_REQUIRED".into());
    }
    if let Ok(mut guard) = state.gh_client_id.lock() {
        *guard = Some(clean_id.to_string());
    }
    if let Some(repo) = repo_name.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        if let Ok(mut guard) = state.gh_repo.lock() {
            *guard = repo;
        }
    }
    Ok(())
}

#[command]
async fn sync_github_device_start(
    client_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<GithubDeviceChallenge, String> {
    if let Some(cid) = client_id.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        if let Ok(mut guard) = state.gh_client_id.lock() {
            *guard = Some(cid);
        }
    }
    let Some(active_id) = resolve_gh_client_id(&state) else {
        return Ok(GithubDeviceChallenge {
            user_code: String::new(),
            verification_uri: "https://github.com/login/device".into(),
            expires_in_sec: 900,
            supported: false,
        });
    };
    let start = start_device_flow(DEFAULT_GITHUB_WEB_BASE, &active_id).await?;
    let challenge = GithubDeviceChallenge {
        user_code: start.user_code.clone(),
        verification_uri: start.verification_uri.clone(),
        expires_in_sec: start.expires_in_sec,
        supported: true,
    };
    if let Ok(mut guard) = state.gh_pending.lock() {
        *guard = Some(start);
    }
    Ok(challenge)
}

#[command]
async fn sync_github_device_poll(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<DeviceFlowPollOutcome, String> {
    let active_id =
        resolve_gh_client_id(&state).ok_or_else(|| "CLIENT_ID_REQUIRED".to_string())?;
    let pending = state
        .gh_pending
        .lock()
        .ok()
        .and_then(|g| g.clone())
        .ok_or_else(|| "DEVICE_FLOW_NOT_STARTED".to_string())?;

    let (outcome, maybe_token) = poll_device_flow_once(
        DEFAULT_GITHUB_WEB_BASE,
        &active_id,
        &pending.device_code,
        pending.interval_sec,
    )
    .await?;

    if let Some(token) = maybe_token {
        write_secret_internal(&app, &state, GITHUB_TOKEN_VAULT_KEY, &token)?;
        if let Ok(mut guard) = state.gh_pending.lock() {
            *guard = None;
        }
    } else if outcome.status == "slow_down" {
        if let Some(next_iv) = outcome.interval_sec {
            if let Ok(mut guard) = state.gh_pending.lock() {
                if let Some(p) = guard.as_mut() {
                    p.interval_sec = next_iv;
                }
            }
        }
    } else if matches!(outcome.status.as_str(), "denied" | "expired") {
        if let Ok(mut guard) = state.gh_pending.lock() {
            *guard = None;
        }
    }
    Ok(outcome)
}

#[command]
async fn sync_github_disconnect(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    delete_secret_internal(&app, &state, GITHUB_TOKEN_VAULT_KEY)?;
    if let Ok(mut guard) = state.gh_pending.lock() {
        *guard = None;
    }
    Ok(())
}

#[command]
async fn sync_push_now(
    repo_name: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<RepoPushSummary, String> {
    let token = read_secret_internal(&app, &state, Some(GITHUB_TOKEN_VAULT_KEY))
        .ok_or_else(|| "NOT_CONNECTED: authorize GitHub Device Flow first.".to_string())?;
    let target_repo = repo_name
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| state.gh_repo.lock().ok().map(|g| g.clone()))
        .unwrap_or_else(|| DEFAULT_SYNC_REPO_NAME.to_string());

    let store = resolve_store(&app)?;
    let keys = store.list().await?;
    let mut files: Vec<(String, String)> = Vec::new();
    for key in keys.into_iter().take(200) {
        if let Some(val) = store.get(&key).await? {
            if let Some(reason) = scan_text_for_secrets(&val) {
                return Err(format!("SECRET_SCAN_BLOCKED: {key} ({reason})"));
            }
            files.push((format!("store/{key}.json"), val));
        }
    }
    files.push((
        "SKILL.md".into(),
        build_portable_pcm_skill_markdown("Zylo Private Ledger"),
    ));

    let summary =
        push_files_to_private_repo(DEFAULT_GITHUB_API_BASE, &token, &target_repo, &files).await?;
    if let Ok(mut guard) = state.gh_last_synced.lock() {
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        *guard = Some(format!("unix:{secs}"));
    }
    Ok(summary)
}

#[command]
async fn sync_export_skill(ledger_name: Option<String>) -> Result<String, String> {
    Ok(build_portable_pcm_skill_markdown(
        ledger_name.as_deref().unwrap_or("Zylo Local Ledger"),
    ))
}

// --- M3 SAF Content-URI Byte-Copy Pipe ---

#[command]
async fn saf_pick_documents(app: AppHandle) -> Result<SafPickResult, String> {
    app.zylo_native().saf_pick_documents()
}

#[command]
async fn saf_pick_folder(app: AppHandle) -> Result<SafPickResult, String> {
    app.zylo_native().saf_pick_folder()
}

#[command]
async fn saf_read_staged(
    staging_id: String,
    rel_path: String,
    app: AppHandle,
) -> Result<SafStagedFilePayload, String> {
    resolve_saf_reader(&app)?
        .read_staged(&staging_id, &rel_path)
        .await
}

#[command]
async fn saf_clear_staging(staging_id: String, app: AppHandle) -> Result<(), String> {
    resolve_saf_reader(&app)?.clear_staging(&staging_id).await
}

#[command]
async fn saf_export_text(
    file_name: String,
    mime_type: String,
    content: String,
    app: AppHandle,
) -> Result<bool, String> {
    app.zylo_native()
        .saf_export_text(&file_name, &mime_type, &content)
}

// --- M3 Zylo Live LAN Read-Only Broadcast (T2 Byte-Only) + NSD ---

#[command]
async fn lan_broadcast_start(
    port: Option<u16>,
    service_name: Option<String>,
    vault_token_ref: Option<String>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<LanBroadcastStatus, String> {
    let bearer = read_secret_internal(&app, &state, vault_token_ref.as_deref());
    let status = state
        .lan
        .start("0.0.0.0", port.unwrap_or(0), bearer)
        .await?;
    if let Some(bound_port) = status.port {
        let name = service_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Zylo Live");
        let _ = app.zylo_native().lan_nsd_register(name, bound_port);
    }
    Ok(status)
}

#[command]
async fn lan_broadcast_stop(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<LanBroadcastStatus, String> {
    app.zylo_native().lan_nsd_unregister();
    Ok(state.lan.stop())
}

#[command]
async fn lan_broadcast_status(state: State<'_, AppState>) -> Result<LanBroadcastStatus, String> {
    Ok(state.lan.status())
}

#[command]
async fn lan_broadcast_emit_raw(
    raw_utf8: String,
    state: State<'_, AppState>,
) -> Result<usize, String> {
    Ok(state.lan.emit_raw_envelope_bytes(&raw_utf8))
}

#[command]
async fn lan_discover_start(app: AppHandle) -> Result<bool, String> {
    Ok(app.zylo_native().lan_nsd_discover())
}

#[command]
async fn lan_discover_stop(app: AppHandle) -> Result<(), String> {
    app.zylo_native().lan_nsd_stop_discover();
    Ok(())
}

// --- M3 Opt-In Live Wiki JIT HTTP Fetcher ---

#[command]
async fn wiki_fetch_extract(api_url: String, query: String) -> Result<WikiFetchResult, String> {
    fetch_wiki_extract(&api_url, &query).await
}

#[command]
async fn wiki_cadence_hint(tier: String, host: Option<String>) -> Result<serde_json::Value, String> {
    let hint: WikiCadenceHint = suggest_wiki_cadence(&tier);
    let priority = host.as_deref().map(classify_wiki_host).unwrap_or("primary");
    Ok(serde_json::json!({
        "tier": hint.tier,
        "mode": hint.mode,
        "minTurnsBetweenFetches": hint.min_turns_between_fetches,
        "priority": priority,
    }))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    std::panic::set_hook(Box::new(|info| {
        let msg = match info.payload().downcast_ref::<&str>() {
            Some(s) => *s,
            None => match info.payload().downcast_ref::<String>() {
                Some(s) => s.as_str(),
                None => "Unknown panic",
            },
        };
        let location = info
            .location()
            .map(|l| format!("{l}"))
            .unwrap_or_else(|| "unknown".into());
        eprintln!("zylo panic: {msg} @ {location}");
    }));

    tauri::Builder::default()
        .plugin(tauri_plugin_haptics::init())
        .plugin(native_plugin::init())
        .manage(AppState {
            vault_fallback: MemoryEncryptedVault::new(),
            sse: SseRegistry::new(),
            engine_slot: ActiveEngineSlot::default(),
            lan: LanBroadcaster::new(),
            gh_client_id: Mutex::new(None),
            gh_pending: Mutex::new(None),
            gh_repo: Mutex::new(DEFAULT_SYNC_REPO_NAME.to_string()),
            gh_last_synced: Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            get_system_insets,
            app_exit_allowed,
            set_keep_screen_on,
            set_motion_tilt_enabled,
            recenter_motion,
            post_observer_notification,
            open_external_url,
            haptic_impact,
            vault_set,
            vault_has,
            vault_delete,
            vault_status,
            http_probe_endpoint,
            sse_open,
            sse_replay,
            sse_abort,
            store_get,
            store_put,
            store_list,
            snapshot_save,
            snapshot_restore,
            snapshot_list,
            check_lock_status,
            validate_index_text,
            hardware_probe,
            probe_hardware,
            recommend_local_models,
            probe_sampler_divergence,
            probe_graphics_backend,
            packs_list,
            packs_install,
            packs_remove,
            engine_hook_status,
            litert_status,
            litert_list_models,
            litert_pick_model,
            litert_cancel_import,
            litert_load_model,
            litert_unload_model,
            litert_delete_model,
            litert_generate_stream,
            litert_cancel_stream,
            litert_download_model,
            tts_stream_scene,
            tts_stop,
            sync_status,
            sync_github_configure,
            sync_github_device_start,
            sync_github_device_poll,
            sync_github_disconnect,
            sync_push_now,
            sync_export_skill,
            saf_pick_documents,
            saf_pick_folder,
            saf_read_staged,
            saf_clear_staging,
            saf_export_text,
            lan_broadcast_start,
            lan_broadcast_stop,
            lan_broadcast_status,
            lan_broadcast_emit_raw,
            lan_discover_start,
            lan_discover_stop,
            wiki_fetch_extract,
            wiki_cadence_hint,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            let _ = handle.emit(
                "zylo://lifecycle",
                LifecyclePayload {
                    state: AppLifecyclePhase::Foreground,
                    thermal: Some(ThermalLevel::Unknown),
                    low_power: Some(false),
                },
            );
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running zylo tauri application");
}