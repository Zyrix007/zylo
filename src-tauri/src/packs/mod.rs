//! Clean native AI engine-hook slot for future optional local inference runtimes.
//!
//! Zero Linux PanVK drivers or model weights are bundled in the APK.
//! When an optional Vulkan/LiteRT runtime is compiled in, it replaces
//! `EmptyLocalEngineHook` inside `ActiveEngineSlot` without changing the
//! Pack Manager or Tauri IPC surface.

use std::path::Path;
use std::sync::Arc;
pub use zylo_caretaker_core::{
    EmptyLocalEngineHook, LocalAiEngineHook, NeedleTelemetryGuard,
};

#[derive(Default)]
struct AndroidLiteRtEngineHook;

impl LocalAiEngineHook for AndroidLiteRtEngineHook {
    fn id(&self) -> &'static str {
        "litertlm-android-0.21.0"
    }
    fn is_loaded(&self, _pack_id: &str) -> bool {
        false
    }
    fn load_pack(&self, _pack_id: &str, _payload_path: &Path) -> Result<(), String> {
        Ok(())
    }
    fn unload_pack(&self, _pack_id: &str) {}
}

#[derive(Clone)]
pub struct ActiveEngineSlot {
    hook: Arc<dyn LocalAiEngineHook>,
}

impl Default for ActiveEngineSlot {
    fn default() -> Self {
        #[cfg(target_os = "android")]
        let hook: Arc<dyn LocalAiEngineHook> = Arc::new(AndroidLiteRtEngineHook);
        #[cfg(not(target_os = "android"))]
        let hook: Arc<dyn LocalAiEngineHook> = Arc::new(EmptyLocalEngineHook);
        Self { hook }
    }
}

impl ActiveEngineSlot {
    pub fn as_hook(&self) -> &dyn LocalAiEngineHook {
        self.hook.as_ref()
    }

    pub fn id(&self) -> &'static str {
        self.hook.id()
    }

    pub fn is_loaded(&self, pack_id: &str) -> bool {
        self.hook.is_loaded(pack_id)
    }

    pub fn load_pack(&self, pack_id: &str, payload_path: &Path) -> Result<(), String> {
        self.hook.load_pack(pack_id, payload_path)
    }

    pub fn unload_pack(&self, pack_id: &str) {
        self.hook.unload_pack(pack_id);
    }
}
