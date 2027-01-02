//! Thin Tauri v2 plugin bridging Kotlin (`dev.zylo.eye.ZyloNativePlugin`) on Android
//! to Rust IPC commands and `zylo://*` WebView event emitters.
//! Uses Tauri's official `Channel` serialization (`__CHANNEL__:<id>`) — zero custom JNI symbols.

use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Emitter, Manager, Runtime,
};
#[cfg(target_os = "android")]
use tauri::ipc::{Channel, InvokeResponseBody};
#[cfg(target_os = "android")]
use tauri::plugin::PluginHandle;
use zylo_caretaker_core::{NativeHardwareInfo, SystemInsets, ThermalLevel};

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
struct StreamNoticeArg<'a> {
    title: &'a str,
    text: &'a str,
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
            let Some(handle) = &self.handle else { return Ok(()); };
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
            let Some(handle) = &self.handle else { return Ok(()); };
            let _: serde_json::Value = handle
                .run_mobile_plugin("setMotionTiltEnabled", EnabledArg { enabled })
                .map_err(|e| e.to_string())?;
        }
        #[cfg(not(target_os = "android"))]
        let _ = enabled;
        Ok(())
    }

    pub fn app_exit_allowed(&self) -> Result<(), String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else { return Ok(()); };
            let _: serde_json::Value = handle
                .run_mobile_plugin("appExitAllowed", ())
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn vault_set(&self, key: &str, secret: &str) -> Result<Option<bool>, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else { return Ok(None); };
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
            let Some(handle) = &self.handle else { return Ok(None); };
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
            let Some(handle) = &self.handle else { return Ok(false); };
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

    /// Strictly Rust-internal reader used only to attach `Authorization: Bearer` headers.
    /// Never exposed via `tauri::generate_handler!`.
    pub fn vault_get_internal(&self, key: &str) -> Result<Option<String>, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else { return Ok(None); };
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

    pub fn probe_hardware(&self) -> Result<Option<NativeHardwareInfo>, String> {
        #[cfg(target_os = "android")]
        {
            let Some(handle) = &self.handle else { return Ok(None); };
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
            let Some(handle) = &self.handle else { return; };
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
            let Some(handle) = &self.handle else { return; };
            let _ = handle
                .run_mobile_plugin::<serde_json::Value>("stopForegroundStream", ());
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
                // Gracefully handle register_android_plugin failure — log to rust_boot.log and continue with stub bridge (handle = None)
                let handle = match api.register_android_plugin(ANDROID_PLUGIN_PACKAGE, ANDROID_PLUGIN_CLASS) {
                    Ok(h) => {
                        bind_android_event_channel(app, &h);
                        Some(h)
                    }
                    Err(e) => {
                        // Log to rust_boot.log (same path as lib.rs breadcrumbs)
                        use std::fs::{create_dir_all, OpenOptions};
                        use std::io::Write;
                        use std::time::{SystemTime, UNIX_EPOCH};
                        let ts = SystemTime::now()
                            .duration_since(UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_millis();
                        let log_line = format!("[{}] register_android_plugin_err: {}\n", ts, e);
                        let path = "/storage/emulated/0/Android/data/dev.zylo.eye/files/rust_boot.log";
                        if let Some(parent) = std::path::Path::new(path).parent() {
                            let _ = create_dir_all(parent);
                        }
                        let _ = OpenOptions::new()
                            .create(true)
                            .append(true)
                            .open(path)
                            .and_then(|mut f| f.write_all(log_line.as_bytes()));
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