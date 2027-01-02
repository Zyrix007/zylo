//! Pure-Rust OS caretaker core for Zylo Eye.
//!
//! Responsibilities:
//! - Safe atomic file storage, CoW snapshots, symlink/traversal guards, and T1 `.zylo_lock`.
//! - Bridge-side indexing leak guard (rejects raw HTTP bodies and scaffolding signatures).
//! - CORS-free `reqwest` (`rustls-tls`) + `eventsource-stream` SSE client with T6 timeouts,
//!   429 backoff metadata, abort handles, and bounded replay buffer.
//! - Hardware/thermal classification, LiteRT-LM recommender, sampler-divergence checks,
//!   and graphics backend fallback selection.
//! - Random-key AES-256-GCM memory/desktop vault fallback (Android uses AndroidKeyStore).
//!
//! Contains ZERO story parsing, canon rules, or crystallization logic.

pub mod hardware;
pub mod http_sse;
pub mod storage;
pub mod types;
pub mod vault;

pub use hardware::*;
pub use http_sse::*;
pub use storage::*;
pub use types::*;
pub use vault::*;
