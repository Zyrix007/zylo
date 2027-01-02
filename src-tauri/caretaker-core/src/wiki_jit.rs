//! Opt-in Live Wiki JIT HTTP fetcher (pure bytes/text; zero semantic divergence logic).
//! Domain-wiki-first ordering (Fandom / Wiki.gg / Miraheze / dedicated wikis),
//! with Wikipedia strictly marked low-priority fallback.

use crate::http_sse::is_loopback_url;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use std::net::IpAddr;
use std::time::Duration;

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WikiFetchResult {
    pub title: String,
    pub source_url: String,
    pub host: String,
    /// `"primary"` for dedicated domain wikis; `"fallback"` for Wikipedia.
    pub priority: String,
    pub extract: String,
    pub truncated: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WikiCadenceHint {
    pub tier: String,
    pub mode: String, // "manual" | "arc_beats" | "strict_verify"
    pub min_turns_between_fetches: u32,
}

pub fn suggest_wiki_cadence(tier: &str) -> WikiCadenceHint {
    match tier.trim().to_ascii_uppercase().as_str() {
        "L1" | "L2" => WikiCadenceHint {
            tier: tier.to_ascii_uppercase(),
            mode: "manual".into(),
            min_turns_between_fetches: 12,
        },
        "L4" | "L5" => WikiCadenceHint {
            tier: tier.to_ascii_uppercase(),
            mode: "strict_verify".into(),
            min_turns_between_fetches: 1,
        },
        _ => WikiCadenceHint {
            tier: tier.to_ascii_uppercase(),
            mode: "arc_beats".into(),
            min_turns_between_fetches: 4,
        },
    }
}

pub fn classify_wiki_host(host: &str) -> &'static str {
    let lower = host.trim().to_ascii_lowercase();
    if lower == "wikipedia.org" || lower.ends_with(".wikipedia.org") {
        "fallback"
    } else {
        "primary"
    }
}

fn is_private_ip_host(host: &str) -> bool {
    let Ok(ip) = host.parse::<IpAddr>() else {
        return false;
    };
    match ip {
        IpAddr::V4(v4) => {
            v4.is_private() || v4.is_link_local() || v4.is_multicast() || v4.is_unspecified()
        }
        IpAddr::V6(v6) => v6.is_unspecified() || v6.is_multicast(),
    }
}

pub async fn fetch_wiki_extract(api_url: &str, query: &str) -> Result<WikiFetchResult, String> {
    let clean_q = query.trim();
    if clean_q.is_empty() {
        return Err("WIKI_EMPTY_QUERY".into());
    }
    let parsed = reqwest::Url::parse(api_url.trim()).map_err(|e| format!("INVALID_URL: {e}"))?;
    let host = parsed.host_str().unwrap_or("").to_string();
    let loopback = is_loopback_url(parsed.as_str());
    if parsed.scheme() != "https" && !(parsed.scheme() == "http" && loopback) {
        return Err("INSECURE_URL: wiki fetches require HTTPS".into());
    }
    if !loopback && is_private_ip_host(&host) {
        return Err("SSRF_BLOCKED: private network host rejected".into());
    }

    let mut req_url = parsed.clone();
    req_url
        .query_pairs_mut()
        .append_pair("action", "query")
        .append_pair("prop", "extracts")
        .append_pair("explaintext", "1")
        .append_pair("redirects", "1")
        .append_pair("titles", clean_q)
        .append_pair("format", "json");

    let client = Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(15))
        .user_agent("zylo-eye/0.1 (opt-in local lookup)")
        .build()
        .map_err(|e| format!("WIKI_CLIENT_ERROR: {e}"))?;

    let resp = client
        .get(req_url)
        .send()
        .await
        .map_err(|e| format!("WIKI_FETCH_FAILED: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("WIKI_HTTP_{}", resp.status().as_u16()));
    }
    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("WIKI_PARSE_FAILED: {e}"))?;

    let pages = json
        .pointer("/query/pages")
        .and_then(|v| v.as_object())
        .ok_or_else(|| "WIKI_NO_PAGES".to_string())?;
    let first = pages
        .values()
        .next()
        .ok_or_else(|| "WIKI_EMPTY_PAGES".to_string())?;
    let title = first.get("title").and_then(|v| v.as_str()).unwrap_or(clean_q).to_string();
    let raw_extract = first.get("extract").and_then(|v| v.as_str()).unwrap_or("").trim();
    if raw_extract.is_empty() {
        return Err("WIKI_NOT_FOUND".into());
    }
    let max_chars = 3_200usize;
    let truncated = raw_extract.chars().count() > max_chars;
    let extract: String = raw_extract.chars().take(max_chars).collect();
    let origin = parsed.origin().ascii_serialization();
    let slug = title.replace(' ', "_");
    Ok(WikiFetchResult {
        title,
        source_url: format!("{origin}/wiki/{slug}"),
        priority: classify_wiki_host(&host).into(),
        host,
        extract,
        truncated,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn prioritizes_domain_wikis_over_wikipedia_and_gates_cadence() {
        assert_eq!(classify_wiki_host("hollowknight.wiki.gg"), "primary");
        assert_eq!(classify_wiki_host("castlevania.fandom.com"), "primary");
        assert_eq!(classify_wiki_host("en.wikipedia.org"), "fallback");
        assert_eq!(suggest_wiki_cadence("L1").mode, "manual");
        assert_eq!(suggest_wiki_cadence("L3").mode, "arc_beats");
        assert_eq!(suggest_wiki_cadence("L5").mode, "strict_verify");
    }

    #[tokio::test]
    async fn fetches_mediawiki_extract_over_loopback() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 1024];
            let _ = sock.read(&mut buf).await;
            let body = r#"{"query":{"pages":{"1":{"title":"Meridian Relay","extract":"An orbital observation station built over the polar arc."}}}}"#;
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            let _ = sock.write_all(resp.as_bytes()).await;
        });

        let res = fetch_wiki_extract(&format!("http://{addr}/w/api.php"), "Meridian Relay")
            .await
            .unwrap();
        assert_eq!(res.title, "Meridian Relay");
        assert!(res.extract.contains("orbital observation station"));
        assert!(!res.truncated);
    }
}
