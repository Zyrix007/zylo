//! Hardware thermal classification, local model recommender (zero bundled weights),
//! LiteRT-LM sampler-divergence verification, and graphics/driver fallback selector.

use crate::types::{
    GraphicsProbeResult, ModelRecommendation, NativeHardwareInfo, RecommenderReport,
    SamplerProbeResult, ThermalLevel,
};

pub const PREFERRED_LITERT_MIN_VERSION: &str = "0.20.0";

/// Maps Android `PowerManager.getCurrentThermalStatus()` codes on API 29+.
/// Strictly reports `ThermalLevel::Unknown` below API 29 (`ac_5b_recommender`).
pub fn thermal_from_android_status(api_level: u32, status_code: i32) -> ThermalLevel {
    if api_level < 29 {
        return ThermalLevel::Unknown;
    }
    match status_code {
        0 => ThermalLevel::Nominal,  // THERMAL_STATUS_NONE
        1 => ThermalLevel::Nominal,  // THERMAL_STATUS_LIGHT
        2 => ThermalLevel::Fair,     // THERMAL_STATUS_MODERATE
        3 => ThermalLevel::Serious,  // THERMAL_STATUS_SEVERE
        4..=6 => ThermalLevel::Critical, // CRITICAL / EMERGENCY / SHUTDOWN
        _ => ThermalLevel::Unknown,
    }
}

/// Parses a semantic version prefix (e.g. `"0.14.2"` -> `(0, 14, 2)`).
pub fn parse_semver_tuple(raw: &str) -> Option<(u32, u32, u32)> {
    let clean = raw.trim().trim_start_matches('v');
    let mut parts = clean.split(|c: char| !c.is_ascii_digit());
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next().unwrap_or("0").parse().ok()?;
    let patch = parts.next().unwrap_or("0").parse().ok()?;
    Some((major, minor, patch))
}

/// Flags LiteRT-LM `0.10–0.16` sampler-latching versions; prefers `>= 0.20`.
pub fn evaluate_litert_version_warning(version: Option<&str>) -> Option<String> {
    let v = version?.trim();
    let (maj, min, _patch) = parse_semver_tuple(v)?;
    if maj == 0 && (10..=16).contains(&min) {
        return Some(format!(
            "LiteRT-LM {v} exhibits sampler-latching; upgrade to >= {PREFERRED_LITERT_MIN_VERSION} or recreate session on sampler change."
        ));
    }
    if maj == 0 && min < 20 {
        return Some(format!(
            "LiteRT-LM {v} is below recommended >= {PREFERRED_LITERT_MIN_VERSION}."
        ));
    }
    None
}

/// Recommends compatible standard and permissive (T4-gated) local models without bundling any weights.
/// Defaults mobile 4B GPU recommendations to Thinking-OFF (user-overridable and persisted in UI).
pub fn recommend_models(
    hw: &NativeHardwareInfo,
    litert_version: Option<&str>,
    allow_permissive_catalog: bool,
) -> RecommenderReport {
    let ram_gb = hw.ram_bytes.map(|b| (b as f32) / (1024.0 * 1024.0 * 1024.0));
    let latch_warning = evaluate_litert_version_warning(litert_version);
    let mut recommendations = Vec::new();

    if ram_gb.map(|r| r >= 5.5).unwrap_or(true) {
        recommendations.push(ModelRecommendation {
            id: "gemma-3-4b-it-int4".into(),
            label: "Compact 4B Instruct (int4)".into(),
            runtime: "litert_lm".into(),
            tier: "standard".into(),
            approx_ram_gb: 3.1,
            default_thinking: false,
            notes: "Mobile 4B GPU profile defaults to Thinking-OFF for predictable pacing.".into(),
        });
        if allow_permissive_catalog {
            recommendations.push(ModelRecommendation {
                id: "qwen-4b-abliterated-q4".into(),
                label: "Compact 4B Permissive (Q4_K_M)".into(),
                runtime: "llama_cpp".into(),
                tier: "permissive".into(),
                approx_ram_gb: 3.3,
                default_thinking: false,
                notes: "BYOM local download only; zero weights bundled in APK.".into(),
            });
        }
    }

    if ram_gb.map(|r| r >= 3.0).unwrap_or(true) {
        recommendations.push(ModelRecommendation {
            id: "small-2b-int4".into(),
            label: "Light 2B Local (int4)".into(),
            runtime: "litert_lm".into(),
            tier: "standard".into(),
            approx_ram_gb: 1.7,
            default_thinking: false,
            notes: "Low-memory profile for sustained mobile thermal headroom.".into(),
        });
    }

    if ram_gb.map(|r| r >= 10.0).unwrap_or(false) {
        recommendations.push(ModelRecommendation {
            id: "mid-8b-q4km".into(),
            label: "Mid 8B Local (Q4_K_M)".into(),
            runtime: "llama_cpp".into(),
            tier: "standard".into(),
            approx_ram_gb: 5.6,
            default_thinking: false,
            notes: "High-RAM profile; verify thermal status before extended sessions.".into(),
        });
    }

    RecommenderReport {
        ram_gb,
        mobile_4b_thinking_default: false,
        preferred_litert_min_version: PREFERRED_LITERT_MIN_VERSION.into(),
        latch_warning,
        recommendations,
    }
}

/// Validates a LiteRT-LM sampler-divergence probe payload (`top_k > 1`, explicit `temperature`,
/// `seed`, `max_completion_tokens`) and flags pre-0.20 session-recreate requirement.
pub fn evaluate_sampler_divergence_probe(
    top_k: Option<i64>,
    temperature: Option<f64>,
    seed: Option<i64>,
    max_completion_tokens: Option<i64>,
    litert_version: Option<&str>,
) -> SamplerProbeResult {
    let mut issues = Vec::new();
    match top_k {
        Some(k) if k > 1 => {}
        _ => issues.push("top_k must be explicitly set to > 1 for LiteRT-LM serve routes.".into()),
    }
    match temperature {
        Some(t) if t.is_finite() && (0.0..=2.0).contains(&t) => {}
        _ => issues.push("temperature must be a finite value in [0, 2].".into()),
    }
    match seed {
        Some(s) if s >= 0 => {}
        _ => issues.push("seed must be a non-negative integer.".into()),
    }
    match max_completion_tokens {
        Some(m) if m > 0 => {}
        _ => issues.push("max_completion_tokens must be a positive integer.".into()),
    }

    let latch_warn = evaluate_litert_version_warning(litert_version);
    let requires_session_recreate = latch_warn.is_some();
    let compliant = issues.is_empty();
    let note = match latch_warn {
        Some(w) => w,
        None if compliant => "Sampler parameters match LiteRT-LM divergence profile.".into(),
        None => "Adjust missing sampler fields before dispatching LiteRT-LM probe.".into(),
    };

    SamplerProbeResult {
        compliant,
        requires_session_recreate,
        issues,
        note,
    }
}

/// Chooses WebGL2 -> Canvas2D -> Plain Text fallback from probed graphics capabilities.
pub fn select_graphics_backend(
    vulkan_supported: bool,
    gles_major: u32,
    ram_bytes: Option<u64>,
    webgl2_available: bool,
    angle_hint: bool,
) -> GraphicsProbeResult {
    let low_memory = ram_bytes.map(|b| b <= 2 * 1024 * 1024 * 1024).unwrap_or(false);
    let (backend, reason) = if webgl2_available && !low_memory && (vulkan_supported || gles_major >= 3) {
        (
            "webgl2",
            if vulkan_supported {
                "Vulkan-capable GPU with WebGL2 and sufficient RAM."
            } else {
                "OpenGL ES 3+ driver with WebGL2 and sufficient RAM."
            },
        )
    } else if gles_major >= 2 || angle_hint || low_memory {
        (
            "canvas2d",
            if low_memory {
                "Low-memory device (<= 2 GB RAM): stepping down to Canvas2D."
            } else {
                "WebGL2 unavailable or legacy GLES: stepping down to Canvas2D."
            },
        )
    } else {
        ("plain_text", "Hardware acceleration unavailable: plain text mode.")
    };

    GraphicsProbeResult {
        recommended_backend: backend.into(),
        vulkan_supported,
        gles_major,
        angle_hint,
        reason: reason.into(),
    }
}

/// Rejects non-loopback endpoints for optional external `renderer.json` IPC emitters.
pub fn is_allowed_renderer_host(host: &str) -> bool {
    matches!(
        host.trim().to_ascii_lowercase().as_str(),
        "127.0.0.1" | "localhost" | "::1" | "[::1]"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn thermal_reports_unknown_below_api_29() {
        assert_eq!(thermal_from_android_status(28, 0), ThermalLevel::Unknown);
        assert_eq!(thermal_from_android_status(29, 0), ThermalLevel::Nominal);
        assert_eq!(thermal_from_android_status(30, 3), ThermalLevel::Serious);
        assert_eq!(thermal_from_android_status(36, 4), ThermalLevel::Critical);
    }

    #[test]
    fn recommender_defaults_4b_thinking_off_and_flags_litert_latch() {
        let hw = NativeHardwareInfo {
            source: "tauri".into(),
            soc: "Snapdragon".into(),
            api_level: Some(36),
            ram_bytes: Some(8 * 1024 * 1024 * 1024),
            avail_storage_bytes: Some(64 * 1024 * 1024 * 1024),
            battery_pct: Some(85),
            charging: Some(false),
            thermal: ThermalLevel::Nominal,
            graphics_backend: "webgl2".into(),
            vulkan_supported: Some(true),
            gles_version: Some("3.2".into()),
            low_power: Some(false),
        };
        let rep = recommend_models(&hw, Some("0.14.1"), true);
        assert!(!rep.mobile_4b_thinking_default);
        assert!(rep.latch_warning.as_deref().unwrap().contains("sampler-latching"));
        assert!(rep.recommendations.iter().any(|r| r.tier == "permissive"));

        let play_rep = recommend_models(&hw, Some("0.20.2"), false);
        assert!(play_rep.latch_warning.is_none());
        assert!(!play_rep.recommendations.iter().any(|r| r.tier == "permissive"));
    }

    #[test]
    fn sampler_probe_and_graphics_fallback_behave_deterministically() {
        let bad = evaluate_sampler_divergence_probe(Some(1), Some(0.7), Some(42), Some(512), Some("0.15.0"));
        assert!(!bad.compliant);
        assert!(bad.requires_session_recreate);

        let good = evaluate_sampler_divergence_probe(Some(40), Some(0.7), Some(42), Some(1024), Some("0.20.1"));
        assert!(good.compliant);
        assert!(!good.requires_session_recreate);

        assert_eq!(
            select_graphics_backend(true, 3, Some(8 * 1024 * 1024 * 1024), true, false).recommended_backend,
            "webgl2"
        );
        assert_eq!(
            select_graphics_backend(true, 3, Some(2 * 1024 * 1024 * 1024), true, false).recommended_backend,
            "canvas2d"
        );
        assert!(is_allowed_renderer_host("127.0.0.1"));
        assert!(!is_allowed_renderer_host("192.168.1.40"));
    }
}
