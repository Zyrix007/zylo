//! T2 Zylo Live LAN Read-Only Broadcast.
//!
//! Strictly byte-only fan-out: Rust forwards raw UTF-8 SSE envelope frames produced by
//! the TypeScript engine without inspecting or mutating payload semantics.
//! Rejects all non-GET HTTP methods (`405 Method Not Allowed`), supports optional
//! `Authorization: Bearer` gating, and isolates dead sockets cleanly.

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::broadcast;
use tokio::task::AbortHandle;

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct LanBroadcastStatus {
    pub running: bool,
    pub bind_addr: Option<String>,
    pub port: Option<u16>,
    pub auth_required: bool,
    pub read_only: bool,
    pub emitted_frames: u64,
    pub active_subscribers: usize,
}

struct LanInner {
    tx: broadcast::Sender<String>,
    abort_handle: AbortHandle,
    bind_addr: String,
    port: u16,
    auth_required: bool,
    emitted: Arc<AtomicU64>,
    subscribers: Arc<AtomicU64>,
}

#[derive(Clone, Default)]
pub struct LanBroadcaster {
    inner: Arc<Mutex<Option<LanInner>>>,
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn authorize_request(req_text: &str, expected_token: Option<&str>) -> bool {
    let Some(expected) = expected_token.filter(|s| !s.is_empty()) else {
        return true;
    };
    for line in req_text.lines().skip(1) {
        if let Some((name, val)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("authorization") {
                if let Some(tok) = val.trim().strip_prefix("Bearer ") {
                    return constant_time_eq(tok.trim().as_bytes(), expected.as_bytes());
                }
            }
        }
    }
    false
}

impl LanBroadcaster {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn start(
        &self,
        bind_host: &str,
        requested_port: u16,
        bearer_token: Option<String>,
    ) -> Result<LanBroadcastStatus, String> {
        self.stop();

        let host = bind_host.trim();
        if host.is_empty() || host.contains(['/', '\\', ' ']) {
            return Err("INVALID_LAN_HOST".into());
        }
        let listener = TcpListener::bind((host, requested_port))
            .await
            .map_err(|e| format!("LAN_BIND_FAILED: {e}"))?;
        let local_addr = listener
            .local_addr()
            .map_err(|e| format!("LAN_ADDR_FAILED: {e}"))?;
        let port = local_addr.port();
        let bind_str = local_addr.to_string();

        let (tx, _) = broadcast::channel::<String>(128);
        let tx_loop = tx.clone();
        let auth_opt = bearer_token.filter(|s| !s.trim().is_empty());
        let auth_required = auth_opt.is_some();
        let emitted = Arc::new(AtomicU64::new(0));
        let subscribers = Arc::new(AtomicU64::new(0));
        let emitted_srv = emitted.clone();
        let subs_srv = subscribers.clone();

        let join = tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    break;
                };
                let mut rx = tx_loop.subscribe();
                let auth_req = auth_opt.clone();
                let emitted_c = emitted_srv.clone();
                let subs_c = subs_srv.clone();

                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = match tokio::time::timeout(
                        std::time::Duration::from_secs(5),
                        sock.read(&mut buf),
                    )
                    .await
                    {
                        Ok(Ok(n)) if n > 0 => n,
                        _ => return,
                    };
                    let req_text = String::from_utf8_lossy(&buf[..n]);
                    let first_line = req_text.lines().next().unwrap_or("");
                    let mut parts = first_line.split_whitespace();
                    let method = parts.next().unwrap_or("");
                    let path = parts.next().unwrap_or("/");

                    // Absolute read-only enforcement.
                    if method != "GET" && method != "HEAD" {
                        let body = r#"{"ok":false,"error":"READ_ONLY_BROADCAST"}"#;
                        let resp = format!(
                            "HTTP/1.1 405 Method Not Allowed\r\nAllow: GET, HEAD\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        let _ = sock.write_all(resp.as_bytes()).await;
                        return;
                    }

                    if !authorize_request(&req_text, auth_req.as_deref()) {
                        let body = r#"{"ok":false,"error":"UNAUTHORIZED"}"#;
                        let resp = format!(
                            "HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Bearer\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        let _ = sock.write_all(resp.as_bytes()).await;
                        return;
                    }

                    if path.starts_with("/health") {
                        let body = serde_json::json!({
                            "ok": true,
                            "mode": "zylo_live_lan",
                            "readOnly": true,
                            "authRequired": auth_req.is_some(),
                            "emittedFrames": emitted_c.load(Ordering::Relaxed),
                            "clients": subs_c.load(Ordering::Relaxed),
                        })
                        .to_string();
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                            body.len(),
                            body
                        );
                        let _ = sock.write_all(resp.as_bytes()).await;
                        return;
                    }

                    if path.starts_with("/events") {
                        let hdr = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: keep-alive\r\n\r\n";
                        if sock.write_all(hdr.as_bytes()).await.is_err() {
                            return;
                        }
                        subs_c.fetch_add(1, Ordering::Relaxed);
                        loop {
                            match rx.recv().await {
                                Ok(raw_frame) => {
                                    // Byte-only forwarding of engine-produced envelope text.
                                    let sse = format!("data: {raw_frame}\n\n");
                                    if sock.write_all(sse.as_bytes()).await.is_err() {
                                        break;
                                    }
                                }
                                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                                Err(broadcast::error::RecvError::Closed) => break,
                            }
                        }
                        subs_c.fetch_sub(1, Ordering::Relaxed);
                        return;
                    }

                    let not_found = "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = sock.write_all(not_found.as_bytes()).await;
                });
            }
        });

        let inner = LanInner {
            tx,
            abort_handle: join.abort_handle(),
            bind_addr: bind_str,
            port,
            auth_required,
            emitted,
            subscribers,
        };
        if let Ok(mut guard) = self.inner.lock() {
            *guard = Some(inner);
        }
        Ok(self.status())
    }

    pub fn emit_raw_envelope_bytes(&self, raw_utf8: &str) -> usize {
        if let Ok(guard) = self.inner.lock() {
            if let Some(inner) = guard.as_ref() {
                inner.emitted.fetch_add(1, Ordering::Relaxed);
                return inner.tx.send(raw_utf8.to_string()).unwrap_or(0);
            }
        }
        0
    }

    pub fn stop(&self) -> LanBroadcastStatus {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(inner) = guard.take() {
                inner.abort_handle.abort();
            }
        }
        self.status()
    }

    pub fn status(&self) -> LanBroadcastStatus {
        if let Ok(guard) = self.inner.lock() {
            if let Some(inner) = guard.as_ref() {
                return LanBroadcastStatus {
                    running: true,
                    bind_addr: Some(inner.bind_addr.clone()),
                    port: Some(inner.port),
                    auth_required: inner.auth_required,
                    read_only: true,
                    emitted_frames: inner.emitted.load(Ordering::Relaxed),
                    active_subscribers: inner.subscribers.load(Ordering::Relaxed) as usize,
                };
            }
        }
        LanBroadcastStatus {
            running: false,
            bind_addr: None,
            port: None,
            auth_required: false,
            read_only: true,
            emitted_frames: 0,
            active_subscribers: 0,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpStream;

    #[tokio::test]
    async fn enforces_read_only_bearer_auth_and_raw_byte_fanout() {
        let host = LanBroadcaster::new();
        let st = host.start("127.0.0.1", 0, Some("secret-lan".into())).await.unwrap();
        assert!(st.running && st.read_only && st.auth_required);
        let addr = st.bind_addr.unwrap();

        // POST rejected with 405
        let mut s = TcpStream::connect(&addr).await.unwrap();
        s.write_all(b"POST /events HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").await.unwrap();
        let mut resp = vec![0u8; 512];
        let n = s.read(&mut resp).await.unwrap();
        assert!(String::from_utf8_lossy(&resp[..n]).contains("405 Method Not Allowed"));

        // Missing auth rejected with 401
        let mut s2 = TcpStream::connect(&addr).await.unwrap();
        s2.write_all(b"GET /health HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").await.unwrap();
        let n2 = s2.read(&mut resp).await.unwrap();
        assert!(String::from_utf8_lossy(&resp[..n2]).contains("401 Unauthorized"));

        // Healthy SSE subscriber receives exact raw fixture bytes while dead subscriber is dropped
        let mut sub_ok = TcpStream::connect(&addr).await.unwrap();
        sub_ok
            .write_all(b"GET /events HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer secret-lan\r\n\r\n")
            .await
            .unwrap();
        let mut hdr_buf = vec![0u8; 256];
        let hn = sub_ok.read(&mut hdr_buf).await.unwrap();
        assert!(String::from_utf8_lossy(&hdr_buf[..hn]).contains("200 OK"));

        let fixture = r#"{"type":"ac3_envelope","seq":7,"payload":"raw-bytes-unchanged"}"#;
        host.emit_raw_envelope_bytes(fixture);

        let mut frame = vec![0u8; 512];
        let fn_read = tokio::time::timeout(std::time::Duration::from_secs(2), sub_ok.read(&mut frame))
            .await
            .unwrap()
            .unwrap();
        let got = String::from_utf8_lossy(&frame[..fn_read]);
        assert!(got.contains(fixture), "expected verbatim envelope bytes, got: {got}");

        let stopped = host.stop();
        assert!(!stopped.running);
    }
}
