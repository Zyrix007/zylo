//! Pure-Rust OS caretaker core for Zylo Eye.
//!
//! Responsibilities:
//! - Safe atomic file storage, CoW snapshots, symlink/traversal guards, and T1 `.zylo_lock`.
//! - Bridge-side indexing leak guard (rejects raw HTTP bodies and scaffolding signatures).
//! - CORS-free `reqwest` (`rustls-tls`) + `eventsource-stream` SSE client with T6 timeouts,
//!   429 backoff metadata, abort handles, and bounded replay buffer.
//! - Hardware/thermal classification, LiteRT-LM recommender, sampler-divergence checks,
//!   and graphics backend fallback selection.
//! - Resumable SHA-256-verified pure-data DLC Pack Manager + local AI engine-hook trait
//!   + Needle 3 telemetry hard-disable guard.
//! - Optional GitHub-only OAuth Device Flow + private-repo Contents API sync + secret scanner.
//! - Read-only LAN byte fan-out broadcast (T2: raw envelope bytes only).
//! - Bounded SAF staging reader and opt-in HTTPS wiki HTTP fetcher.
//! - Random-key AES-256-GCM memory/desktop vault fallback (Android uses AndroidKeyStore).
//!
//! Contains zero narrative, schema, or domain semantics.

pub mod github_sync;
pub mod hardware;
pub mod http_sse;
pub mod lan_broadcast;
pub mod packs;
pub mod saf_import;
pub mod storage;
pub mod types;
pub mod vault;
pub mod wiki_jit;

pub use github_sync::*;
pub use hardware::*;
pub use http_sse::*;
pub use lan_broadcast::*;
pub use packs::*;
pub use saf_import::*;
pub use storage::*;
pub use types::*;
pub use vault::*;
pub use wiki_jit::*;
