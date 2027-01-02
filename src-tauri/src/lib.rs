//! Zylo Eye — Tauri v2 Native Bridge (Android + Desktop)
//!
//! Matches `apps/eye/src/native/bridge.ts` command surface exactly (camelCase JSON).
//! Rust moves bytes, holds OS handles, senses hardware, and guards secrets.
//! Never parses story semantics or touches frozen core.

mod native_plugin;

use native_plugin::{desktop_fallback_hardware, ZyloNativeExt};
use std::sync::Arc;
use tauri::{command, AppHandle, Emitter, Manager, State};
use tauri_plugin_haptics::{HapticsExt, ImpactFeedbackStyle, NotificationFeedbackType};
use zylo_caretaker_core::{
    default_pack_catalog, evaluate_sampler_divergence_probe, execute_http_probe, recommend_models,
    select_graphics_backend, spawn_sse_stream, validate_indexable_text, AppLifecyclePhase,
    CheckpointMeta, GithubDeviceChallenge, GraphicsProbeResult, HapticKind, HttpProbeRequest,
    HttpProbeResponse, LeakGuardVerdict, LifecyclePayload, LocalCaretakerStore,
    MemoryEncryptedVault, NativeHardwareInfo, PackCatalogEntry, RecommenderReport,
    SamplerProbeResult, SseChunkEvent, SseOpenRequest, SseRegistry, StoreLockStatus,
    SyncStatusSnapshot, SystemInsets, ThermalLevel,
};

struct AppState {
    vault_fallback: MemoryEncryptedVault,
    sse: SseRegistry,
    catalog: Vec<PackCatalogEntry>,
}

fn resolve_store(app: &AppHandle) -> Result<LocalCaretakerStore, String> {
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("DATA_DIR_UNAVAILABLE: {e}"))?;
    Ok(LocalCaretakerStore::new(dir))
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

// --- Insets, Back, Lifecycle, Motion ---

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
async fn haptic_impact(kind: HapticKind, app: AppHandle) -> Result<(), String> {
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
    if let Err(err) = res {
        let _ = err;
    }
    Ok(())
}

// --- Keystore / Encrypted Vault (Write-Only From JS) ---

#[command]
async fn vault_set(key: String, secret: String, app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    if let Some(ok) = app.zylo_native().vault_set(&key, &secret)? {
        return Ok(ok);
    }
    state.vault_fallback.set(&key, &secret)
}

#[command]
async fn vault_has(key: String, app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    if let Some(has) = app.zylo_native().vault_has(&key)? {
        return Ok(has);
    }
    Ok(state.vault_fallback.has(&key))
}

#[command]
async fn vault_delete(key: String, app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if app.zylo_native().vault_delete(&key)? {
        return Ok(());
    }
    state.vault_fallback.delete(&key)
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
        let is_terminal = matches!(chunk.kind.as_str(), "done" | "error" | "aborted" | "rate_limited");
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
async fn sse_abort(stream_id: String, app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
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
async fn snapshot_save(name: String, data: String, app: AppHandle) -> Result<CheckpointMeta, String> {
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

// --- M3 Honest Empty-State Stubs (Zero Bundled Weights / Zero Fake PCM) ---

#[command]
async fn packs_list(state: State<'_, AppState>) -> Result<Vec<PackCatalogEntry>, String> {
    Ok(state.catalog.clone())
}

#[command]
async fn packs_install(pack_id: String) -> Result<(), String> {
    Err(format!(
        "Pack installation ships in M3 ({pack_id}). No local weights downloaded."
    ))
}

#[command]
async fn packs_remove(_pack_id: String) -> Result<(), String> {
    Ok(())
}

#[command]
async fn tts_stream_scene(
    _speaker_id: String,
    _voice_id: String,
    _text: String,
) -> Result<(), String> {
    Err("No local voice pack installed. Scene audio ships in M3.".into())
}

#[command]
async fn tts_stop() -> Result<(), String> {
    Ok(())
}

#[command]
async fn sync_status() -> Result<SyncStatusSnapshot, String> {
    Ok(SyncStatusSnapshot {
        enabled: false,
        connected: false,
        repo: None,
        last_synced_at: None,
        pending_commits: 0,
        backend: "local_only".into(),
    })
}

#[command]
async fn sync_github_device_start() -> Result<GithubDeviceChallenge, String> {
    Ok(GithubDeviceChallenge {
        user_code: String::new(),
        verification_uri: "https://github.com/login/device".into(),
        expires_in_sec: 900,
        supported: false,
    })
}

#[command]
async fn sync_push_now() -> Result<(), String> {
    Err("Local-only mode. GitHub private sync ships in M3.".into())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Breadcrumbs to rust_boot.log (Android: /storage/emulated/0/Android/data/dev.zylo.eye/files/)
    fn breadcrumb(step: &str) {
        use std::fs::{create_dir_all, OpenOptions};
        use std::io::Write;
        use std::time::{SystemTime, UNIX_EPOCH};

        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();

        let log_line = format!("[{}] {}\n", ts, step);
        eprintln!("BOOT: {}", step);

        #[cfg(target_os = "android")]
        {
            let path = "/storage/emulated/0/Android/data/dev.zylo.eye/files/rust_boot.log";
            if let Some(parent) = std::path::Path::new(path).parent() {
                let _ = create_dir_all(parent);
            }
            let _ = OpenOptions::new()
                .create(true)
                .append(true)
                .open(path)
                .and_then(|mut f| f.write_all(log_line.as_bytes()));
        }
        #[cfg(not(target_os = "android"))]
        {
            if let Some(dir) = dirs::data_local_dir() {
                let _ = create_dir_all(&dir);
                let _ = OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(dir.join("rust_boot.log"))
                    .and_then(|mut f| f.write_all(log_line.as_bytes()));
            }
        }
    }

    // Panic hook — writes to rust_panic.log in same dir as rust_boot.log (never panics)
    std::panic::set_hook(Box::new(|info| {
        use std::fs::{create_dir_all, OpenOptions};
        use std::io::Write;
        use std::time::{SystemTime, UNIX_EPOCH};

        let msg = match info.payload().downcast_ref::<&str>() {
            Some(s) => *s,
            None => match info.payload().downcast_ref::<String>() {
                Some(s) => s.as_str(),
                None => "Unknown panic",
            },
        };
        let location = info.location().map(|l| format!("{}", l)).unwrap_or_else(|| "unknown".into());
        let payload = format!("PANIC: {} @ {}", msg, location);
        eprintln!("{}", payload);

        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        let log_line = format!("[{}] {}\n", ts, payload);

        #[cfg(target_os = "android")]
        {
            let path = "/storage/emulated/0/Android/data/dev.zylo.eye/files/rust_panic.log";
            if let Some(parent) = std::path::Path::new(path).parent() {
                let _ = create_dir_all(parent);
            }
            let _ = OpenOptions::new()
                .create(true)
                .append(true)
                .open(path)
                .and_then(|mut f| f.write_all(log_line.as_bytes()));
        }
        #[cfg(not(target_os = "android"))]
        {
            if let Some(dir) = dirs::data_local_dir() {
                let _ = create_dir_all(&dir);
                let _ = OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(dir.join("zylo_panic.log"))
                    .and_then(|mut f| f.write_all(log_line.as_bytes()));
            }
        }
    }));

    breadcrumb("r1_run_enter");

    let haptics_plugin = tauri_plugin_haptics::init();
    breadcrumb("r2_builder_ready");

    let native_plugin = native_plugin::init();
    breadcrumb("r3_setup_enter");

    let builder = tauri::Builder::default()
        .plugin(haptics_plugin)
        .plugin(native_plugin)
        .manage(AppState {
            vault_fallback: MemoryEncryptedVault::new(),
            sse: SseRegistry::new(),
            catalog: default_pack_catalog(),
        })
        .invoke_handler(tauri::generate_handler![
            get_system_insets,
            app_exit_allowed,
            set_keep_screen_on,
            set_motion_tilt_enabled,
            haptic_impact,
            vault_set,
            vault_has,
            vault_delete,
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
            tts_stream_scene,
            tts_stop,
            sync_status,
            sync_github_device_start,
            sync_push_now,
        ])
        .setup(|app| {
            breadcrumb("r4_plugin_reg_ok_or_err");
            let handle = app.handle().clone();
            let _ = handle.emit(
                "zylo://lifecycle",
                LifecyclePayload {
                    state: AppLifecyclePhase::Foreground,
                    thermal: Some(ThermalLevel::Unknown),
                    low_power: Some(false),
                },
            );
            breadcrumb("r5_setup_exit");
            Ok(())
        });

    builder
        .run(tauri::generate_context!())
        .expect("error while running zylo tauri application");
}