//! CORS-free `reqwest` (`rustls-tls`, `stream`, `json`) + `eventsource-stream` SSE client.
//!
//! T6 timeout policy:
//! - NO default 30-second timeout on generation routes.
//! - Local loopback routes default to `240_000 ms` (4 min).
//! - Remote API routes default to `120_000 ms` (2 min).
//! - Silent thinking pauses of 60–70s+ remain legal within the route timeout.
//! - HTTP 429 returns structured rate-limit metadata + Retry-After backoff hint (no retry storm).

use crate::types::{HttpProbeRequest, HttpProbeResponse, SseChunkEvent, SseOpenRequest};
use eventsource_stream::Eventsource;
use futures_util::StreamExt;
use reqwest::{Client, Method};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::task::AbortHandle;
use uuid::Uuid;

pub const DEFAULT_LOCAL_SSE_TIMEOUT_MS: u64 = 240_000;
pub const DEFAULT_API_SSE_TIMEOUT_MS: u64 = 120_000;
pub const DEFAULT_PROBE_TIMEOUT_MS: u64 = 8_000;
pub const MAX_REPLAY_CHUNKS: usize = 256;
pub const MAX_REPLAY_BYTES: usize = 256 * 1024;

pub fn is_loopback_url(raw_url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(raw_url) else {
        return false;
    };
    matches!(
        parsed.host_str().map(|h| h.to_ascii_lowercase()).as_deref(),
        Some("127.0.0.1") | Some("localhost") | Some("[::1]") | Some("::1")
    )
}

/// Validates outbound URL scheme strictly (`http` or `https` only).
pub fn validate_http_url(raw_url: &str) -> Result<reqwest::Url, String> {
    let parsed = reqwest::Url::parse(raw_url.trim())
        .map_err(|e| format!("INVALID_URL: {e}"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("INVALID_URL: only http and https URLs are permitted".into());
    }
    Ok(parsed)
}

/// T6 per-route timeout policy: NEVER imposes a 30s default cutoff on generation routes.
pub fn resolve_sse_timeout_ms(url: &str, runtime: Option<&str>, explicit_ms: Option<u64>) -> u64 {
    if let Some(ms) = explicit_ms {
        if ms >= 1_000 {
            return ms;
        }
    }
    let is_local_runtime = matches!(runtime, Some("litert_lm" | "ollama" | "llama_cpp"));
    if is_local_runtime || is_loopback_url(url) {
        DEFAULT_LOCAL_SSE_TIMEOUT_MS
    } else {
        DEFAULT_API_SSE_TIMEOUT_MS
    }
}

/// Parses HTTP `Retry-After` seconds header into milliseconds (clamped to `[500ms, 60s]`).
pub fn parse_retry_after_ms(header_val: Option<&str>) -> u64 {
    let secs = header_val
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(4);
    secs.saturating_mul(1_000).clamp(500, 60_000)
}

/// Bounded per-stream ring buffer surviving brief screen-off / WebView suspension.
#[derive(Default)]
pub struct ReplayBuffer {
    chunks: VecDeque<SseChunkEvent>,
    total_bytes: usize,
}

impl ReplayBuffer {
    pub fn push(&mut self, ev: SseChunkEvent) {
        self.total_bytes += ev.data.len();
        self.chunks.push_back(ev);
        while self.chunks.len() > MAX_REPLAY_CHUNKS || self.total_bytes > MAX_REPLAY_BYTES {
            if let Some(old) = self.chunks.pop_front() {
                self.total_bytes = self.total_bytes.saturating_sub(old.data.len());
            } else {
                break;
            }
        }
    }

    pub fn since(&self, after_seq: u64) -> Vec<SseChunkEvent> {
        self.chunks
            .iter()
            .filter(|ev| ev.seq > after_seq)
            .cloned()
            .collect()
    }
}

#[derive(Clone, Default)]
pub struct SseRegistry {
    active: Arc<Mutex<HashMap<String, AbortHandle>>>,
    replays: Arc<Mutex<HashMap<String, ReplayBuffer>>>,
}

impl SseRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&self, stream_id: String, handle: AbortHandle) {
        if let Ok(mut map) = self.active.lock() {
            map.insert(stream_id.clone(), handle);
        }
        if let Ok(mut rep) = self.replays.lock() {
            rep.insert(stream_id, ReplayBuffer::default());
            // Keep at most 8 stream replay histories in memory.
            while rep.len() > 8 {
                if let Some(k) = rep.keys().next().cloned() {
                    rep.remove(&k);
                } else {
                    break;
                }
            }
        }
    }

    pub fn record(&self, ev: SseChunkEvent) {
        if let Ok(mut rep) = self.replays.lock() {
            rep.entry(ev.stream_id.clone()).or_default().push(ev);
        }
    }

    pub fn replay_since(&self, stream_id: &str, after_seq: u64) -> Vec<SseChunkEvent> {
        self.replays
            .lock()
            .ok()
            .and_then(|map| map.get(stream_id).map(|b| b.since(after_seq)))
            .unwrap_or_default()
    }

    pub fn finish(&self, stream_id: &str) {
        if let Ok(mut map) = self.active.lock() {
            map.remove(stream_id);
        }
    }

    pub fn abort(&self, stream_id: &str) -> bool {
        let handle = self
            .active
            .lock()
            .ok()
            .and_then(|mut map| map.remove(stream_id));
        if let Some(h) = handle {
            h.abort();
            true
        } else {
            false
        }
    }

    pub fn active_count(&self) -> usize {
        self.active.lock().map(|m| m.len()).unwrap_or(0)
    }
}

/// Executes a CORS-free endpoint probe with optional Bearer secret injected strictly in Rust.
pub async fn execute_http_probe(
    req: HttpProbeRequest,
    bearer_secret: Option<String>,
) -> Result<HttpProbeResponse, String> {
    let parsed = validate_http_url(&req.url)?;
    let loopback = is_loopback_url(parsed.as_str());
    let timeout_ms = req.timeout_ms.unwrap_or(DEFAULT_PROBE_TIMEOUT_MS).clamp(1_000, 60_000);
    let client = Client::builder()
        .timeout(Duration::from_millis(timeout_ms))
        .build()
        .map_err(|e| format!("CLIENT_BUILD_FAILED: {e}"))?;

    let mut builder = client.get(parsed.clone());
    for (k, v) in &req.headers {
        if !k.eq_ignore_ascii_case("authorization") {
            builder = builder.header(k, v);
        }
    }
    if let Some(secret) = bearer_secret.as_deref() {
        if !secret.is_empty() {
            builder = builder.bearer_auth(secret);
        }
    }

    let started = Instant::now();
    let resp = builder
        .send()
        .await
        .map_err(|e| format!("PROBE_FAILED: {e}"))?;
    let status = resp.status().as_u16();
    let retry_after_ms = if status == 429 {
        let h = resp
            .headers()
            .get("retry-after")
            .and_then(|v| v.to_str().ok());
        Some(parse_retry_after_ms(h))
    } else {
        None
    };
    let text = resp.text().await.unwrap_or_default();
    let preview = match bearer_secret.as_deref() {
        Some(s) if !s.is_empty() => text.replace(s, "[redacted]"),
        _ => text,
    };

    let max_preview_chars = if status < 400 { 2 * 1024 * 1024 } else { 500 };
    let body_preview: String = preview.chars().take(max_preview_chars).collect();

    Ok(HttpProbeResponse {
        url: parsed.to_string(),
        status,
        ok: status < 400,
        is_loopback: loopback,
        rate_limited: status == 429,
        retry_after_ms,
        body_preview,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

/// Spawns a CORS-free SSE stream over `reqwest` + `eventsource-stream`.
/// Calls `emit(event)` for each frame and records frames into `registry` for wake replay.
pub async fn spawn_sse_stream<F>(
    req: SseOpenRequest,
    bearer_secret: Option<String>,
    registry: SseRegistry,
    emit: F,
) -> Result<String, String>
where
    F: Fn(SseChunkEvent) + Send + Sync + 'static,
{
    let parsed = validate_http_url(&req.url)?;
    let timeout_ms = resolve_sse_timeout_ms(parsed.as_str(), req.runtime.as_deref(), req.timeout_ms);
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_millis(timeout_ms))
        .build()
        .map_err(|e| format!("CLIENT_BUILD_FAILED: {e}"))?;

    let method = if req.method.eq_ignore_ascii_case("GET") {
        Method::GET
    } else {
        Method::POST
    };

    let mut builder = client
        .request(method, parsed)
        .header("Accept", "text/event-stream, application/x-ndjson, application/json");

    for (k, v) in &req.headers {
        if !k.eq_ignore_ascii_case("authorization") {
            builder = builder.header(k, v);
        }
    }
    if let Some(secret) = bearer_secret.as_deref() {
        if !secret.is_empty() {
            builder = builder.bearer_auth(secret);
        }
    }
    if let Some(body) = req.body {
        builder = builder
            .header("Content-Type", "application/json")
            .body(body);
    }

    let resp = builder
        .send()
        .await
        .map_err(|e| format!("SSE_CONNECT_FAILED: {e}"))?;

    let status = resp.status();
    let stream_id = Uuid::new_v4().to_string();

    if status.as_u16() == 429 {
        let retry_ms = parse_retry_after_ms(
            resp.headers()
                .get("retry-after")
                .and_then(|v| v.to_str().ok()),
        );
        let ev = SseChunkEvent {
            stream_id: stream_id.clone(),
            seq: 1,
            kind: "rate_limited".into(),
            data: format!("Rate limited (HTTP 429). Retry after {retry_ms} ms."),
            retry_after_ms: Some(retry_ms),
        };
        registry.record(ev.clone());
        emit(ev);
        return Err(format!("RATE_LIMIT_429: retry after {retry_ms} ms"));
    }

    if !status.is_success() {
        return Err(format!("HTTP_ERROR: SSE connect failed with status {status}"));
    }

    let reg_task = registry.clone();
    let sid_task = stream_id.clone();
    let secret_opt = bearer_secret.clone();

    let join = tokio::spawn(async move {
        let mut seq: u64 = 0;
        let mut stream = resp.bytes_stream().eventsource();
        while let Some(item) = stream.next().await {
            match item {
                Ok(ev) => {
                    let mut data = ev.data;
                    if let Some(s) = secret_opt.as_deref() {
                        if !s.is_empty() {
                            data = data.replace(s, "[redacted]");
                        }
                    }
                    if data.trim() == "[DONE]" {
                        seq += 1;
                        let done_ev = SseChunkEvent {
                            stream_id: sid_task.clone(),
                            seq,
                            kind: "done".into(),
                            data,
                            retry_after_ms: None,
                        };
                        reg_task.record(done_ev.clone());
                        emit(done_ev);
                        reg_task.finish(&sid_task);
                        return;
                    }
                    seq += 1;
                    let chunk = SseChunkEvent {
                        stream_id: sid_task.clone(),
                        seq,
                        kind: "data".into(),
                        data,
                        retry_after_ms: None,
                    };
                    reg_task.record(chunk.clone());
                    emit(chunk);
                }
                Err(e) => {
                    seq += 1;
                    let err_ev = SseChunkEvent {
                        stream_id: sid_task.clone(),
                        seq,
                        kind: "error".into(),
                        data: format!("Stream interrupted: {e}"),
                        retry_after_ms: None,
                    };
                    reg_task.record(err_ev.clone());
                    emit(err_ev);
                    reg_task.finish(&sid_task);
                    return;
                }
            }
        }
        seq += 1;
        let done_ev = SseChunkEvent {
            stream_id: sid_task.clone(),
            seq,
            kind: "done".into(),
            data: String::new(),
            retry_after_ms: None,
        };
        reg_task.record(done_ev.clone());
        emit(done_ev);
        reg_task.finish(&sid_task);
    });

    registry.register(stream_id.clone(), join.abort_handle());
    Ok(stream_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::AsyncWriteExt;
    use tokio::net::TcpListener;

    #[test]
    fn enforces_t6_per_route_timeouts() {
        assert_eq!(
            resolve_sse_timeout_ms("http://127.0.0.1:8000/v1/chat/completions", None, None),
            240_000
        );
        assert_eq!(
            resolve_sse_timeout_ms("https://api.example.com/v1/chat/completions", Some("openai_ofm"), None),
            120_000
        );
        assert_eq!(
            resolve_sse_timeout_ms("https://api.example.com/v1/chat/completions", None, Some(180_000)),
            180_000
        );
        assert!(resolve_sse_timeout_ms("https://api.example.com/v1/chat/completions", None, None) > 70_000);
    }

    #[test]
    fn replay_buffer_is_bounded_and_ordered() {
        let mut buf = ReplayBuffer::default();
        for i in 1..=300u64 {
            buf.push(SseChunkEvent {
                stream_id: "s1".into(),
                seq: i,
                kind: "data".into(),
                data: format!("c{i}"),
                retry_after_ms: None,
            });
        }
        let all = buf.since(0);
        assert_eq!(all.len(), MAX_REPLAY_CHUNKS);
        assert_eq!(all.first().unwrap().seq, 45);
        assert_eq!(buf.since(298).len(), 2);
    }

    #[tokio::test]
    async fn streams_sse_over_loopback_and_handles_429() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let body = "data: {\"chunk\":1}\n\ndata: [DONE]\n\n";
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = sock.write_all(resp.as_bytes()).await;
        });

        let reg = SseRegistry::new();
        let received = Arc::new(Mutex::new(Vec::<SseChunkEvent>::new()));
        let rec_clone = received.clone();
        let sid = spawn_sse_stream(
            SseOpenRequest {
                url: format!("http://{addr}/v1/chat/completions"),
                method: "POST".into(),
                body: Some("{}".into()),
                headers: HashMap::new(),
                vault_key_ref: None,
                runtime: Some("litert_lm".into()),
                timeout_ms: None,
            },
            None,
            reg.clone(),
            move |ev| {
                rec_clone.lock().unwrap().push(ev);
            },
        )
        .await
        .unwrap();

        tokio::time::sleep(Duration::from_millis(80)).await;
        let evs = reg.replay_since(&sid, 0);
        assert_eq!(evs.len(), 2);
        assert_eq!(evs[0].kind, "data");
        assert_eq!(evs[1].kind, "done");
        assert_eq!(reg.active_count(), 0);
    }

    #[tokio::test]
    async fn handles_429_retry_after_without_retry_storm() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let resp = "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 7\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            let _ = sock.write_all(resp.as_bytes()).await;
        });

        let reg = SseRegistry::new();
        let captured = Arc::new(Mutex::new(Vec::<SseChunkEvent>::new()));
        let cap_clone = captured.clone();
        let err = spawn_sse_stream(
            SseOpenRequest {
                url: format!("http://{addr}/v1/chat/completions"),
                method: "POST".into(),
                body: Some("{}".into()),
                headers: HashMap::new(),
                vault_key_ref: None,
                runtime: Some("openai_ofm".into()),
                timeout_ms: None,
            },
            None,
            reg,
            move |ev| cap_clone.lock().unwrap().push(ev),
        )
        .await
        .unwrap_err();
        assert!(err.contains("RATE_LIMIT_429"));
        assert!(err.contains("7000 ms"));
        let evs = captured.lock().unwrap();
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].kind, "rate_limited");
        assert_eq!(evs[0].retry_after_ms, Some(7000));
    }

    #[tokio::test]
    async fn abort_cancels_active_sse_stream() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let resp = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\n\r\ndata: {\"chunk\":0}\n\n";
            let _ = sock.write_all(resp.as_bytes()).await;
            tokio::time::sleep(Duration::from_secs(10)).await;
        });

        let reg = SseRegistry::new();
        let sid = spawn_sse_stream(
            SseOpenRequest {
                url: format!("http://{addr}/v1/chat/completions"),
                method: "POST".into(),
                body: Some("{}".into()),
                headers: HashMap::new(),
                vault_key_ref: None,
                runtime: Some("litert_lm".into()),
                timeout_ms: None,
            },
            None,
            reg.clone(),
            |_ev| {},
        )
        .await
        .unwrap();
        assert_eq!(reg.active_count(), 1);
        assert!(reg.abort(&sid));
        assert_eq!(reg.active_count(), 0);
    }

    #[tokio::test]
    async fn probe_preserves_large_models_json_response() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let entries: Vec<String> = (0..120)
            .map(|i| format!(r#"{{"id":"nvidia/model-{i:03}","object":"model"}}"#))
            .collect();
        let body = format!(r#"{{"object":"list","data":[{}]}}"#, entries.join(","));
        assert!(body.len() > 4000);
        let body_clone = body.clone();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body_clone.len(),
                body_clone
            );
            let _ = sock.write_all(resp.as_bytes()).await;
        });

        let res = execute_http_probe(
            HttpProbeRequest {
                url: format!("http://{addr}/v1/models"),
                vault_key_ref: None,
                timeout_ms: Some(5000),
                headers: HashMap::new(),
            },
            None,
        )
        .await
        .unwrap();
        assert!(res.ok);
        let parsed: serde_json::Value = serde_json::from_str(&res.body_preview).unwrap();
        assert_eq!(parsed["data"].as_array().unwrap().len(), 120);
    }
}
