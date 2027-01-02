//! Thin Tauri v2 plugin bridging Kotlin (`dev.zylo.eye.ZyloNativePlugin`) on Android
//! to Rust IPC commands and `zylo://*` WebView event emitters.
//! Uses Tauri's official `Channel` serialization (`__CHANNEL__:<id>`) — zero custom JNI symbols.

use serde::{Deserialize, Serialize};
use serde_json::json;
#[cfg(target_os = "android")]
use tauri::ipc::{Channel, InvokeResponseBody};
#[cfg(target_os = "android")]
use tauri::plugin::PluginHandle;
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Emitter, Manager, Runtime,
};
use zylo_caretaker_core::{HapticKind, NativeHardwareInfo, SystemInsets, ThermalLevel};

#[cfg(target_os = "android")]
const ANDROID_PLUGIN_PACKAGE: &str = "dev.zylo.eye";
#[cfg(target_os = "android")]
const ANDROID_PLUGIN_CLASS: &str = "ZyloNativePlugin";

pub struct ZyloNativeBridge<R: Runtime> {
    #[cfg(target_os = "android")]
    handle: Option<PluginHandle<R>>,
    #[cfg(not(target_os = "android"))]
    _marker: std::marker::PhantomData<R>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct VaultStatusInfo {
    pub scheme: String,
    pub security_level: String,
    pub strong_box_backed: bool,
    pub available: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SafPickedFileEntry {
    pub name: String,
    pub rel_path: String,
    pub mime_type: String,
    pub bytes: u64,
    pub writable: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SafPickResult {
    pub staging_id: String,
    pub files: Vec<SafPickedFileEntry>,
    pub total_bytes: u64,
    pub truncated: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BoolReply {
    ok: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SecretReply {
    secret: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PathReply {
    path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct KeyArg<'a> {
    key: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VaultSetArg<'a> {
    key: &'a str,
    secret: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EnabledArg {
    enabled: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HapticArg<'a> {
    kind: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StreamNoticeArg<'a> {
    title: &'a str,
    text: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenUrlArg<'a> {
    url: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SafExportArg<'a> {
    file_name: &'a str,
    mime_type: &'a str,
    content: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LanRegisterArg<'a> {
    service_name: &'a str,
    port: u16,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LiteRtLoadArg<'a> {
    model_path: &'a str,
    backend: &'a str,
    max_num_tokens: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LiteRtFileArg<'a> {
    file_name: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LiteRtStreamIdArg<'a> {
    stream_id: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LiteRtGenerateArg<'a> {
    stream_id: &'a str,
    system_prompt: &'a str,
    user_prompt: &'a str,
    temperature: f64,
    top_k: i32,
    seed: i32,
    max_output_tokens: i32,
    enable_thinking: bool,
}

fn haptic_kind_str(kind: &HapticKind) -> &'static str {
    match kind {
        HapticKind::Selection => "selection",
        HapticKind::Light => "light",
        HapticKind::Medium => "medium",
        HapticKind::Heavy => "heavy",
        HapticKind::Success => "success",
        HapticKind::Warning => "warning",
    }
}

impl<R: Runtime> ZyloNativeBridge<R> {
    pub fn get_system_insets(&self) -> Result<SystemInsets, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Ok(SystemInsets::default());
            };
            handle
                .run_mobile_plugin("getSystemInsets", ())
                .map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "android"))]
        Ok(SystemInsets::default())
    }

    pub fn set_keep_screen_on(&self, enabled: bool) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Ok(());
            };
            let _: serde_json::Value = handle
                .run_mobile_plugin("setKeepScreenOn", EnabledArg { enabled })
                .map_err(|e| e.to_string())?;
        }
        #[cfg(not(target_os = "android"))]
        let _ = enabled;
        Ok(())
    }

    pub fn set_motion_tilt_enabled(&self, enabled: bool) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Ok(());
            };
            let _: serde_json::Value = handle
                .run_mobile_plugin("setMotionTiltEnabled", EnabledArg { enabled })
                .map_err(|e| e.to_string())?;
        }
        #[cfg(not(target_os = "android"))]
        let _ = enabled;
        Ok(())
    }

    pub fn recenter_motion(&self) -> Result<bool, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Ok(false);
            };
            let reply: BoolReply = handle
                .run_mobile_plugin("recenterMotion", ())
                .map_err(|e| e.to_string())?;
            return Ok(reply.ok);
        }
        #[cfg(not(target_os = "android"))]
        Ok(false)
    }

    pub fn haptic_calibrated(&self, kind: &HapticKind) -> bool {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return false;
            };
            return handle
                .run_mobile_plugin::<BoolReply>(
                    "hapticCalibrated",
                    HapticArg {
                        kind: haptic_kind_str(kind),
                    },
                )
                .map(|r| r.ok)
                .unwrap_or(false);
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = kind;
            false
        }
    }

    pub fn app_exit_allowed(&self) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Ok(());
            };
            let _: serde_json::Value = handle
                .run_mobile_plugin("appExitAllowed", ())
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn post_observer_notification(&self, title: &str, text: &str) -> bool {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return false;
            };
            return handle
                .run_mobile_plugin::<BoolReply>(
                    "postObserverNotification",
                    StreamNoticeArg { title, text },
                )
                .map(|r| r.ok)
                .unwrap_or(false);
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = (title, text);
            false
        }
    }

    pub fn open_external_url(&self, url: &str) -> bool {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return false;
            };
            return handle
                .run_mobile_plugin::<BoolReply>("openExternalUrl", OpenUrlArg { url })
                .map(|r| r.ok)
                .unwrap_or(false);
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = url;
            false
        }
    }

    pub fn vault_set(&self, key: &str, secret: &str) -> Result<Option<bool>, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Ok(None);
            };
            let reply: BoolReply = handle
                .run_mobile_plugin("vaultSet", VaultSetArg { key, secret })
                .map_err(|e| e.to_string())?;
            return Ok(Some(reply.ok));
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = (key, secret);
            Ok(None)
        }
    }

    pub fn vault_has(&self, key: &str) -> Result<Option<bool>, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Ok(None);
            };
            let reply: BoolReply = handle
                .run_mobile_plugin("vaultHas", KeyArg { key })
                .map_err(|e| e.to_string())?;
            return Ok(Some(reply.ok));
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = key;
            Ok(None)
        }
    }

    pub fn vault_delete(&self, key: &str) -> Result<bool, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Ok(false);
            };
            let _: serde_json::Value = handle
                .run_mobile_plugin("vaultDelete", KeyArg { key })
                .map_err(|e| e.to_string())?;
            return Ok(true);
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = key;
            Ok(false)
        }
    }

    pub fn vault_status(&self) -> Option<VaultStatusInfo> {
        #[cfg(target_os = "android")]
        {
            let handle = self.handle.as_ref()?;
            return handle.run_mobile_plugin("vaultStatus", ()).ok();
        }
        #[cfg(not(target_os = "android"))]
        None
    }

    pub fn get_files_dir(&self) -> Option<std::path::PathBuf> {
        #[cfg(target_os = "android")]
        {
            let handle = self.handle.as_ref()?;
            let reply: PathReply = handle.run_mobile_plugin("getFilesDir", ()).ok()?;
            if reply.path.trim().is_empty() {
                return None;
            }
            return Some(std::path::PathBuf::from(reply.path));
        }
        #[cfg(not(target_os = "android"))]
        None
    }

    /// Strictly Rust-internal reader used only to attach `Authorization: Bearer` headers.
    /// Never exposed via `tauri::generate_handler!`.
    pub fn vault_get_internal(&self, key: &str) -> Result<Option<String>, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Ok(None);
            };
            let reply: SecretReply = handle
                .run_mobile_plugin("vaultGetInternal", KeyArg { key })
                .map_err(|e| e.to_string())?;
            return Ok(reply.secret);
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = key;
            Ok(None)
        }
    }

    pub fn saf_pick_documents(&self) -> Result<SafPickResult, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Err("SAF_UNAVAILABLE".into());
            };
            return handle
                .run_mobile_plugin("safPickDocuments", ())
                .map_err(|e| e.to_string());
        }
        #[cfg(not(target_os = "android"))]
        Err("SAF_UNAVAILABLE_ON_HOST".into())
    }

    pub fn saf_pick_folder(&self) -> Result<SafPickResult, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Err("SAF_UNAVAILABLE".into());
            };
            return handle
                .run_mobile_plugin("safPickFolder", ())
                .map_err(|e| e.to_string());
        }
        #[cfg(not(target_os = "android"))]
        Err("SAF_UNAVAILABLE_ON_HOST".into())
    }

    pub fn saf_export_text(&self, file_name: &str, mime_type: &str, content: &str) -> Result<bool, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Err("SAF_UNAVAILABLE".into());
            };
            let reply: BoolReply = handle
                .run_mobile_plugin(
                    "safExportText",
                    SafExportArg {
                        file_name,
                        mime_type,
                        content,
                    },
                )
                .map_err(|e| e.to_string())?;
            return Ok(reply.ok);
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = (file_name, mime_type, content);
            Err("SAF_UNAVAILABLE_ON_HOST".into())
        }
    }

    pub fn lan_nsd_register(&self, service_name: &str, port: u16) -> bool {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return false;
            };
            return handle
                .run_mobile_plugin::<BoolReply>(
                    "lanNsdRegister",
                    LanRegisterArg { service_name, port },
                )
                .map(|r| r.ok)
                .unwrap_or(false);
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = (service_name, port);
            false
        }
    }

    pub fn lan_nsd_unregister(&self) {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return;
            };
            let _ = handle.run_mobile_plugin::<serde_json::Value>("lanNsdUnregister", ());
        }
    }

    pub fn lan_nsd_discover(&self) -> bool {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return false;
            };
            return handle
                .run_mobile_plugin::<BoolReply>("lanNsdDiscover", ())
                .map(|r| r.ok)
                .unwrap_or(false);
        }
        #[cfg(not(target_os = "android"))]
        false
    }

    pub fn lan_nsd_stop_discover(&self) {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return;
            };
            let _ = handle.run_mobile_plugin::<serde_json::Value>("lanNsdStopDiscover", ());
        }
    }

    pub fn probe_hardware(&self) -> Result<Option<NativeHardwareInfo>, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Ok(None);
            };
            let info: NativeHardwareInfo = handle
                .run_mobile_plugin("probeHardware", ())
                .map_err(|e| e.to_string())?;
            return Ok(Some(info));
        }
        #[cfg(not(target_os = "android"))]
        Ok(None)
    }

    pub fn start_foreground_stream(&self, title: &str, text: &str) {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return;
            };
            let _ = handle.run_mobile_plugin::<serde_json::Value>(
                "startForegroundStream",
                StreamNoticeArg { title, text },
            );
        }
        #[cfg(not(target_os = "android"))]
        let _ = (title, text);
    }

    pub fn stop_foreground_stream(&self) {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return;
            };
            let _ = handle.run_mobile_plugin::<serde_json::Value>("stopForegroundStream", ());
        }
    }

    pub fn litert_status(&self) -> serde_json::Value {
        #[cfg(target_os = "android")]
        {
            if let Some(handle) = &self.handle {
                if let Ok(val) = handle.run_mobile_plugin::<serde_json::Value>("litertStatus", ()) {
                    return val;
                }
            }
        }
        json!({
            "available": false,
            "runtime": "litertlm-android",
            "version": "0.21.0",
            "loaded": false,
            "modelPath": serde_json::Value::Null,
            "modelName": serde_json::Value::Null,
            "backend": "gpu",
            "busy": false,
            "modelsDir": "",
            "freeBytes": 0
        })
    }

    pub fn litert_list_models(&self) -> serde_json::Value {
        #[cfg(target_os = "android")]
        {
            if let Some(handle) = &self.handle {
                if let Ok(val) = handle.run_mobile_plugin::<serde_json::Value>("litertListModels", ()) {
                    return val;
                }
            }
        }
        json!({ "models": [], "freeBytes": 0, "modelsDir": "" })
    }

    pub fn litert_pick_model(&self) -> Result<serde_json::Value, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Err("LITERT_UNAVAILABLE".into());
            };
            return handle
                .run_mobile_plugin("litertPickModel", ())
                .map_err(|e| e.to_string());
        }
        #[cfg(not(target_os = "android"))]
        Err("LITERT_ANDROID_ONLY".into())
    }

    pub fn litert_cancel_import(&self) {
        #[cfg(target_os = "android")]
        {
            if let Some(handle) = &self.handle {
                let _ = handle.run_mobile_plugin::<serde_json::Value>("litertCancelImport", ());
            }
        }
    }

    pub fn litert_load_model(
        &self,
        model_path: &str,
        backend: &str,
        max_num_tokens: u32,
    ) -> Result<serde_json::Value, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Err("LITERT_UNAVAILABLE".into());
            };
            return handle
                .run_mobile_plugin(
                    "litertLoadModel",
                    LiteRtLoadArg {
                        model_path,
                        backend,
                        max_num_tokens,
                    },
                )
                .map_err(|e| e.to_string());
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = (model_path, backend, max_num_tokens);
            Err("LITERT_ANDROID_ONLY".into())
        }
    }

    pub fn litert_unload_model(&self) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            if let Some(handle) = &self.handle {
                let _: serde_json::Value = handle
                    .run_mobile_plugin("litertUnloadModel", ())
                    .map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }

    pub fn litert_delete_model(&self, file_name: &str) -> Result<bool, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Err("LITERT_UNAVAILABLE".into());
            };
            let reply: BoolReply = handle
                .run_mobile_plugin("litertDeleteModel", LiteRtFileArg { file_name })
                .map_err(|e| e.to_string())?;
            return Ok(reply.ok);
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = file_name;
            Ok(false)
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn litert_generate_stream(
        &self,
        stream_id: &str,
        system_prompt: &str,
        user_prompt: &str,
        temperature: f64,
        top_k: i32,
        seed: i32,
        max_output_tokens: i32,
        enable_thinking: bool,
    ) -> Result<String, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return Err("LITERT_UNAVAILABLE".into());
            };
            let reply: serde_json::Value = handle
                .run_mobile_plugin(
                    "litertGenerateStream",
                    LiteRtGenerateArg {
                        stream_id,
                        system_prompt,
                        user_prompt,
                        temperature,
                        top_k,
                        seed,
                        max_output_tokens,
                        enable_thinking,
                    },
                )
                .map_err(|e| e.to_string())?;
            return Ok(reply
                .get("streamId")
                .and_then(|v| v.as_str())
                .unwrap_or(stream_id)
                .to_string());
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = (
                stream_id,
                system_prompt,
                user_prompt,
                temperature,
                top_k,
                seed,
                max_output_tokens,
                enable_thinking,
            );
            Err("LITERT_ANDROID_ONLY".into())
        }
    }

    pub fn litert_cancel_stream(&self, stream_id: &str) -> bool {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else {
                return false;
            };
            return handle
                .run_mobile_plugin::<BoolReply>(
                    "litertCancelStream",
                    LiteRtStreamIdArg { stream_id },
                )
                .map(|r| r.ok)
                .unwrap_or(false);
        }
        #[cfg(not(target_os = "android"))]
        {
            let _ = stream_id;
            false
        }
    }
}

pub trait ZyloNativeExt<R: Runtime> {
    fn zylo_native(&self) -> &ZyloNativeBridge<R>;
}

impl<R: Runtime, T: Manager<R>> ZyloNativeExt<R> for T {
    fn zylo_native(&self) -> &ZyloNativeBridge<R> {
        self.state::<ZyloNativeBridge<R>>().inner()
    }
}

#[cfg(target_os = "android")]
fn bind_android_event_channel<R: Runtime>(app: &AppHandle<R>, handle: &PluginHandle<R>) {
    let app_clone = app.clone();
    let ch = Channel::<serde_json::Value>::new(move |msg: InvokeResponseBody| {
        if let InvokeResponseBody::Json(raw) = msg {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                if let Some(ev_name) = val.get("event").and_then(|v| v.as_str()) {
                    let payload = val.get("payload").cloned().unwrap_or_else(|| json!({}));
                    let _ = app_clone.emit(ev_name, payload);
                }
            }
        }
        Ok(())
    });
    let _ = handle.run_mobile_plugin::<serde_json::Value>(
        "setEventChannel",
        json!({ "channel": ch }),
    );
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("zylo-native")
        .setup(|app, api| {
            #[cfg(target_os = "android")]
            let bridge = {
                let handle =
                    match api.register_android_plugin(ANDROID_PLUGIN_PACKAGE, ANDROID_PLUGIN_CLASS)
                    {
                        Ok(h) => {
                            bind_android_event_channel(app, &h);
                            Some(h)
                        }
                        Err(e) => {
                            eprintln!("zylo-native plugin registration failed: {e}");
                            None
                        }
                    };
                ZyloNativeBridge { handle }
            };
            #[cfg(not(target_os = "android"))]
            let bridge = {
                let _ = (app, api);
                ZyloNativeBridge {
                    _marker: std::marker::PhantomData,
                }
            };
            app.manage(bridge);
            Ok(())
        })
        .build()
}

pub fn desktop_fallback_hardware() -> NativeHardwareInfo {
    NativeHardwareInfo {
        source: "tauri".into(),
        soc: std::env::consts::ARCH.into(),
        api_level: None,
        ram_bytes: None,
        avail_storage_bytes: None,
        battery_pct: None,
        charging: None,
        thermal: ThermalLevel::Nominal,
        graphics_backend: "webgl2".into(),
        vulkan_supported: None,
        gles_version: None,
        low_power: Some(false),
    }
}