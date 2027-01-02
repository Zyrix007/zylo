//! Optional GitHub-only OAuth Device Flow + private-repo Contents API sync
//! + portable PCM Skill export.
//!
//! Security guarantees:
//! - Requires ONLY `client_id` (zero `client_secret` embedded in APK, per GitHub Docs).
//! - Token is stored strictly inside AndroidKeyStore / desktop vault (`github_oauth_token`),
//!   never returned to WebView JS or written to world folders.
//! - Deterministic pre-commit secret scanner blocks pushes containing tokens or keys.

use base64::Engine as _;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::time::Duration;

pub const DEFAULT_GITHUB_WEB_BASE: &str = "https://github.com";
pub const DEFAULT_GITHUB_API_BASE: &str = "https://api.github.com";
pub const GITHUB_TOKEN_VAULT_KEY: &str = "github_oauth_token";
pub const DEFAULT_SYNC_REPO_NAME: &str = "zylo-private-ledger";

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in_sec: u32,
    pub interval_sec: u32,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DeviceFlowPollOutcome {
    /// `"authorized"` | `"pending"` | `"slow_down"` | `"denied"` | `"expired"` | `"error"`
    pub status: String,
    pub interval_sec: Option<u32>,
    pub message: String,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RepoPushSummary {
    pub repo: String,
    pub committed_files: u32,
    pub blocked_secrets: Vec<String>,
}

/// Deterministic pre-commit secret scanner rejecting common API keys and private key blocks.
pub fn scan_text_for_secrets(content: &str) -> Option<&'static str> {
    const MARKERS: &[(&str, &str)] = &[
        ("ghp_", "GitHub classic token pattern"),
        ("github_pat_", "GitHub fine-grained token pattern"),
        ("gho_", "GitHub OAuth token pattern"),
        ("sk-ant-", "Anthropic API key pattern"),
        ("sk-proj-", "OpenAI project key pattern"),
        ("AKIA", "AWS access key prefix"),
        ("-----BEGIN PRIVATE KEY-----", "PEM private key block"),
        ("-----BEGIN RSA PRIVATE KEY-----", "RSA private key block"),
    ];
    for &(needle, label) in MARKERS {
        if content.contains(needle) {
            return Some(label);
        }
    }
    None
}

fn build_client() -> Result<Client, String> {
    Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(30))
        .user_agent("zylo-eye-android/0.1")
        .build()
        .map_err(|e| format!("GH_CLIENT_ERROR: {e}"))
}

pub async fn start_device_flow(
    web_base: &str,
    client_id: &str,
) -> Result<DeviceFlowStart, String> {
    let cid = client_id.trim();
    if cid.is_empty() {
        return Err("CLIENT_ID_REQUIRED: enter a GitHub OAuth App client_id (no secret needed).".into());
    }
    let url = format!("{}/login/device/code", web_base.trim_end_matches('/'));
    let resp = build_client()?
        .post(url)
        .header("Accept", "application/json")
        .form(&[("client_id", cid), ("scope", "repo")])
        .send()
        .await
        .map_err(|e| format!("GH_DEVICE_START_FAILED: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("GH_DEVICE_HTTP_{}", resp.status().as_u16()));
    }
    let val: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("GH_DEVICE_PARSE_FAILED: {e}"))?;
    let device_code = val.get("device_code").and_then(|v| v.as_str()).unwrap_or("").to_string();
    let user_code = val.get("user_code").and_then(|v| v.as_str()).unwrap_or("").to_string();
    if device_code.is_empty() || user_code.is_empty() {
        let err = val.get("error_description").and_then(|v| v.as_str()).unwrap_or("missing device_code");
        return Err(format!("GH_DEVICE_REJECTED: {err}"));
    }
    Ok(DeviceFlowStart {
        device_code,
        user_code,
        verification_uri: val
            .get("verification_uri")
            .and_then(|v| v.as_str())
            .unwrap_or("https://github.com/login/device")
            .to_string(),
        expires_in_sec: val.get("expires_in").and_then(|v| v.as_u64()).unwrap_or(900) as u32,
        interval_sec: val.get("interval").and_then(|v| v.as_u64()).unwrap_or(5) as u32,
    })
}

/// Polls GitHub once for Device Flow completion. Returns `(outcome, optional_token)`.
/// Caller MUST store `optional_token` directly in the OS Keystore vault and never send it to JS.
pub async fn poll_device_flow_once(
    web_base: &str,
    client_id: &str,
    device_code: &str,
    current_interval_sec: u32,
) -> Result<(DeviceFlowPollOutcome, Option<String>), String> {
    let url = format!("{}/login/oauth/access_token", web_base.trim_end_matches('/'));
    let resp = build_client()?
        .post(url)
        .header("Accept", "application/json")
        .form(&[
            ("client_id", client_id.trim()),
            ("device_code", device_code.trim()),
            ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
        ])
        .send()
        .await
        .map_err(|e| format!("GH_POLL_FAILED: {e}"))?;
    let val: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("GH_POLL_PARSE_FAILED: {e}"))?;

    if let Some(tok) = val.get("access_token").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
        return Ok((
            DeviceFlowPollOutcome {
                status: "authorized".into(),
                interval_sec: None,
                message: "GitHub token stored in hardware vault.".into(),
            },
            Some(tok.to_string()),
        ));
    }

    match val.get("error").and_then(|v| v.as_str()).unwrap_or("unknown") {
        "authorization_pending" => Ok((
            DeviceFlowPollOutcome {
                status: "pending".into(),
                interval_sec: Some(current_interval_sec.max(5)),
                message: "Waiting for browser authorization.".into(),
            },
            None,
        )),
        "slow_down" => {
            let next_iv = val
                .get("interval")
                .and_then(|v| v.as_u64())
                .map(|v| v as u32)
                .unwrap_or_else(|| current_interval_sec.saturating_add(5));
            Ok((
                DeviceFlowPollOutcome {
                    status: "slow_down".into(),
                    interval_sec: Some(next_iv),
                    message: format!("Polling slowed to {next_iv}s per GitHub response."),
                },
                None,
            ))
        }
        "access_denied" => Ok((
            DeviceFlowPollOutcome {
                status: "denied".into(),
                interval_sec: None,
                message: "Authorization declined.".into(),
            },
            None,
        )),
        "expired_token" => Ok((
            DeviceFlowPollOutcome {
                status: "expired".into(),
                interval_sec: None,
                message: "Device code expired. Start again to issue a fresh code.".into(),
            },
            None,
        )),
        other => Ok((
            DeviceFlowPollOutcome {
                status: "error".into(),
                interval_sec: None,
                message: format!("GitHub OAuth error: {other}"),
            },
            None,
        )),
    }
}

pub async fn push_files_to_private_repo(
    api_base: &str,
    token: &str,
    repo_name: &str,
    files: &[(String, String)],
) -> Result<RepoPushSummary, String> {
    let clean_base = api_base.trim_end_matches('/');
    let client = build_client()?;

    // Pre-flight secret scan on every file before touching GitHub.
    let mut blocked = Vec::new();
    for (rel_path, content) in files {
        if let Some(reason) = scan_text_for_secrets(content) {
            blocked.push(format!("{rel_path} ({reason})"));
        }
    }
    if !blocked.is_empty() {
        return Err(format!("SECRET_SCAN_BLOCKED: {}", blocked.join(", ")));
    }

    let me: serde_json::Value = client
        .get(format!("{clean_base}/user"))
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("GH_USER_FAILED: {e}"))?
        .error_for_status()
        .map_err(|e| format!("GH_USER_HTTP: {}", e.status().map(|s| s.as_u16()).unwrap_or(0)))?
        .json()
        .await
        .map_err(|e| format!("GH_USER_PARSE: {e}"))?;

    let owner = me
        .get("login")
        .and_then(|v| v.as_str())
        .ok_or_else(|| "GH_USER_MISSING_LOGIN".to_string())?;
    let clean_repo = repo_name.trim().trim_matches('/');
    let full_name = if clean_repo.contains('/') {
        clean_repo.to_string()
    } else {
        format!("{owner}/{clean_repo}")
    };

    // Check repo exists; create private repo if 404.
    let check_resp = client
        .get(format!("{clean_base}/repos/{full_name}"))
        .bearer_auth(token)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("GH_REPO_CHECK_FAILED: {e}"))?;

    if check_resp.status().as_u16() == 404 {
        let bare = clean_repo.split('/').last().unwrap_or(DEFAULT_SYNC_REPO_NAME);
        let create_resp = client
            .post(format!("{clean_base}/user/repos"))
            .bearer_auth(token)
            .header("Accept", "application/vnd.github+json")
            .json(&serde_json::json!({
                "name": bare,
                "private": true,
                "auto_init": true,
                "description": "Zylo private portable ledger backup"
            }))
            .send()
            .await
            .map_err(|e| format!("GH_REPO_CREATE_FAILED: {e}"))?;
        if !create_resp.status().is_success() {
            return Err(format!("GH_REPO_CREATE_HTTP_{}", create_resp.status().as_u16()));
        }
    } else if !check_resp.status().is_success() {
        return Err(format!("GH_REPO_CHECK_HTTP_{}", check_resp.status().as_u16()));
    }

    let mut committed = 0u32;
    for (rel_path, content) in files {
        let clean_path = rel_path.trim().trim_start_matches('/').replace('\\', "/");
        if clean_path.is_empty() || clean_path.contains("..") {
            continue;
        }
        let content_url = format!("{clean_base}/repos/{full_name}/contents/{clean_path}");
        let existing_sha = match client
            .get(&content_url)
            .bearer_auth(token)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
        {
            Ok(r) if r.status().is_success() => r
                .json::<serde_json::Value>()
                .await
                .ok()
                .and_then(|v| v.get("sha").and_then(|s| s.as_str()).map(|s| s.to_string())),
            _ => None,
        };

        let encoded = base64::engine::general_purpose::STANDARD.encode(content.as_bytes());
        let mut body = serde_json::json!({
            "message": format!("chore(zylo-ledger): sync {clean_path}"),
            "content": encoded,
        });
        if let Some(sha) = existing_sha {
            body["sha"] = serde_json::Value::String(sha);
        }

        let put_resp = client
            .put(&content_url)
            .bearer_auth(token)
            .header("Accept", "application/vnd.github+json")
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("GH_PUT_FAILED: {e}"))?;
        if !put_resp.status().is_success() {
            return Err(format!("GH_PUT_HTTP_{}: {clean_path}", put_resp.status().as_u16()));
        }
        committed += 1;
    }

    Ok(RepoPushSummary {
        repo: full_name,
        committed_files: committed,
        blocked_secrets: blocked,
    })
}

/// Generates a portable PCM `SKILL.md` so CLI/IDE agents (Antigravity, Qwen Code, Termux)
/// can inspect and commit against the plain Git ledger without running an MCP server.
pub fn build_portable_pcm_skill_markdown(ledger_name: &str) -> String {
    let title = ledger_name.trim().if_empty_or("Zylo Local Ledger");
    format!(
        "---\nname: zylo-ledger-sync\ndescription: Read and commit portable Zylo local ledger files directly via git pull/push without a live MCP server.\n---\n\n# {title} — Portable Ledger Skill\n\n## Layout\n- `store/` — Atomic UTF-8 records written by the local app harness.\n- `checkpoints/` — Immutable FNV-64 checksummed snapshots.\n- `events/` — Append-only per-actor JSONL records.\n\n## Safety Rules\n1. Never commit API keys, OAuth tokens, `.env` files, or raw HTTP headers.\n2. Run `git pull --rebase` before appending records from another device.\n3. Verify checksums before restoring any checkpoint file.\n4. Keep files plain UTF-8 JSON/JSONL so the repository remains 100% portable across GitHub, Codeberg, GitLab, or self-hosted Git.\n"
    )
}

trait StrFallback {
    fn if_empty_or<'a>(&'a self, fallback: &'a str) -> &'a str;
}

impl StrFallback for str {
    fn if_empty_or<'a>(&'a self, fallback: &'a str) -> &'a str {
        if self.is_empty() { fallback } else { self }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn secret_scanner_blocks_tokens_and_allows_plain_ledger() {
        assert!(scan_text_for_secrets("token=ghp_1234567890abcdef").is_some());
        assert!(scan_text_for_secrets("-----BEGIN PRIVATE KEY-----").is_some());
        assert!(scan_text_for_secrets(r#"{"status":"nominal","entries":2}"#).is_none());
        let skill = build_portable_pcm_skill_markdown("Meridian");
        assert!(skill.contains("name: zylo-ledger-sync"));
        assert!(skill.contains("Meridian"));
    }

    #[tokio::test]
    async fn device_flow_handles_start_slow_down_and_authorization() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            for step in 0..3 {
                if let Ok((mut sock, _)) = listener.accept().await {
                    let mut buf = [0u8; 2048];
                    let _ = sock.read(&mut buf).await;
                    let body = match step {
                        0 => r#"{"device_code":"dev_1","user_code":"ABCD-1234","verification_uri":"https://github.com/login/device","expires_in":900,"interval":5}"#,
                        1 => r#"{"error":"slow_down","interval":10}"#,
                        _ => r#"{"access_token":"gho_mock_token_123"}"#,
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                }
            }
        });

        let base = format!("http://{addr}");
        let start = start_device_flow(&base, "Ov23liTestClient").await.unwrap();
        assert_eq!(start.user_code, "ABCD-1234");

        let (slow, tok1) = poll_device_flow_once(&base, "Ov23liTestClient", &start.device_code, 5)
            .await
            .unwrap();
        assert_eq!(slow.status, "slow_down");
        assert_eq!(slow.interval_sec, Some(10));
        assert!(tok1.is_none());

        let (auth, tok2) = poll_device_flow_once(&base, "Ov23liTestClient", &start.device_code, 10)
            .await
            .unwrap();
        assert_eq!(auth.status, "authorized");
        assert_eq!(tok2.as_deref(), Some("gho_mock_token_123"));
    }
}
