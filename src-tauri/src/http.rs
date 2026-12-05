//! Every request to the screen goes through here, not through the webview's
//! fetch: the screen serves plain http on the local network, which a webview
//! would block or need CORS for.

use std::net::{IpAddr, SocketAddr};
use std::time::{Duration, Instant};

use base64::Engine;
use bytes::Bytes;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::State;

use crate::discovery::Discovery;

/// What the page asks for.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenRequest {
    method: String,
    url: String,
    /// The request body, base64-encoded (pictures are binary).
    #[serde(default)]
    body_base64: Option<String>,
    #[serde(default)]
    content_type: Option<String>,
    /// The whole request, connecting included.
    #[serde(default)]
    timeout_ms: Option<u64>,
}

/// What the screen answered, with what it took.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenResponse {
    status: u16,
    status_text: String,
    headers: Vec<(String, String)>,
    /// The body as text: everything the screen sends is JSON or plain text.
    body: String,
    elapsed_ms: u64,
    bytes_sent: u64,
    bytes_received: u64,
    /// Where a `.local` name was found, e.g. "192.168.0.16 (mDNS)".
    resolved: Option<String>,
}

/// Why a request failed, with how long it took to fail.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScreenError {
    /// "timeout", "refused", "unreachable", "resolve", "bad-url" or "other".
    kind: &'static str,
    message: String,
    elapsed_ms: u64,
    resolved: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    sent: u64,
    total: u64,
}

const CONNECT_TIMEOUT: Duration = Duration::from_secs(6);
const CHUNK: usize = 16 * 1024;

fn fail(kind: &'static str, message: impl Into<String>, started: Instant, resolved: Option<String>) -> ScreenError {
    ScreenError { kind, message: message.into(), elapsed_ms: started.elapsed().as_millis() as u64, resolved }
}

/// Plain words for why a request didn't get an answer.
fn describe(error: &reqwest::Error, timeout: Duration) -> (&'static str, String) {
    if error.is_timeout() {
        return ("timeout", format!("no answer within {} s", timeout.as_secs_f32().round()));
    }
    // Look for the operating system's own reason.
    let mut source: Option<&(dyn std::error::Error + 'static)> = std::error::Error::source(error);
    while let Some(inner) = source {
        if let Some(io) = inner.downcast_ref::<std::io::Error>() {
            use std::io::ErrorKind::*;
            return match io.kind() {
                ConnectionRefused => ("refused", "connection refused: nothing is listening at that address and port".into()),
                TimedOut => ("timeout", format!("couldn't connect within {} s", CONNECT_TIMEOUT.as_secs())),
                HostUnreachable | NetworkUnreachable => (
                    "unreachable",
                    format!(
                        "{io}: this device can't reach that address. Check it's on the same Wi-Fi as the screen{}",
                        if cfg!(target_os = "macos") {
                            ", and that Kybernetics is allowed in System Settings → Privacy & Security → Local Network"
                        } else if cfg!(target_os = "ios") {
                            ", and that Local Network is on for Kybernetics in Settings → Privacy & Security → Local Network"
                        } else {
                            ""
                        }
                    ),
                ),
                ConnectionReset | ConnectionAborted | BrokenPipe | UnexpectedEof => {
                    ("dropped", format!("the screen dropped the connection ({io})"))
                }
                _ => ("other", io.to_string()),
            };
        }
        source = inner.source();
    }
    let mut text = error.to_string();
    let mut source = std::error::Error::source(error);
    while let Some(inner) = source {
        text.push_str(": ");
        text.push_str(&inner.to_string());
        source = inner.source();
    }
    ("other", text)
}

/// Finds a `.local` name: from discovery, the system's resolver, or by asking over mDNS.
async fn resolve_local(discovery: &Discovery, host: &str, port: u16) -> Option<(IpAddr, &'static str)> {
    if let Some(ip) = discovery.known_address(host) {
        return Some((ip, "found by discovery"));
    }
    // macOS answers .local names itself (mDNSResponder); Android usually doesn't.
    if !cfg!(target_os = "android") {
        let lookup = tokio::net::lookup_host((host, port));
        if let Ok(Ok(mut found)) = tokio::time::timeout(Duration::from_millis(2500), lookup).await {
            if let Some(addr) = found.find(|addr| addr.is_ipv4()) {
                return Some((addr.ip(), "system resolver"));
            }
        }
    }
    let host = host.to_string();
    let found = tokio::task::spawn_blocking({
        let discovery = discovery.clone();
        move || discovery.resolve_hostname(&host, Duration::from_millis(3000))
    })
    .await
    .ok()
    .flatten();
    found.map(|ip| (ip, "mDNS"))
}

#[tauri::command]
pub async fn screen_request(
    discovery: State<'_, Discovery>,
    request: ScreenRequest,
    on_progress: Channel<Progress>,
) -> Result<ScreenResponse, ScreenError> {
    let started = Instant::now();
    let timeout = Duration::from_millis(request.timeout_ms.unwrap_or(10_000).clamp(500, 600_000));
    let url = url::Url::parse(&request.url).map_err(|e| fail("bad-url", format!("not an address: {e}"), started, None))?;
    if url.scheme() != "http" {
        return Err(fail("bad-url", "the screen only speaks plain http://", started, None));
    }
    let host = url.host_str().unwrap_or_default().trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty() {
        return Err(fail("bad-url", "no host in that address", started, None));
    }
    let port = url.port_or_known_default().unwrap_or(80);

    let mut client = reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(timeout)
        .no_proxy()
        // The screen has only a few sockets: don't keep idle connections open.
        .pool_max_idle_per_host(0);
    let mut resolved = None;
    if host.ends_with(".local") {
        match resolve_local(&discovery, &host, port).await {
            Some((ip, how)) => {
                resolved = Some(format!("{ip} ({how})"));
                client = client.resolve(&host, SocketAddr::new(ip, port));
            }
            None => {
                let message = format!("couldn't find {host} on this network (no mDNS answer)");
                log::warn!(target: "http", "{} {} failed: {message}", request.method, request.url);
                return Err(fail("resolve", message, started, None));
            }
        }
    }
    let client = client.build().map_err(|e| fail("other", e.to_string(), started, resolved.clone()))?;

    let method = reqwest::Method::from_bytes(request.method.as_bytes())
        .map_err(|_| fail("bad-url", format!("unknown method {}", request.method), started, None))?;
    let mut builder = client.request(method, url.clone());
    let mut bytes_sent = 0u64;
    if let Some(encoded) = &request.body_base64 {
        let body = base64::engine::general_purpose::STANDARD
            .decode(encoded)
            .map_err(|e| fail("other", format!("body isn't base64: {e}"), started, None))?;
        let total = body.len() as u64;
        bytes_sent = total;
        if let Some(content_type) = &request.content_type {
            builder = builder.header(reqwest::header::CONTENT_TYPE, content_type);
        }
        // The screen needs Content-Length: it can't read a chunked body.
        builder = builder.header(reqwest::header::CONTENT_LENGTH, total);
        // Sent in pieces so the page can show how far the picture has got.
        let body = Bytes::from(body);
        let chunks: Vec<Bytes> = (0..body.len()).step_by(CHUNK).map(|at| body.slice(at..(at + CHUNK).min(body.len()))).collect();
        let channel = on_progress.clone();
        let mut sent = 0u64;
        let _ = channel.send(Progress { sent: 0, total });
        let stream = futures_util::stream::iter(chunks.into_iter().map(move |chunk| {
            sent += chunk.len() as u64;
            let _ = channel.send(Progress { sent, total });
            Ok::<Bytes, std::io::Error>(chunk)
        }));
        builder = builder.body(reqwest::Body::wrap_stream(stream));
    }

    let response = match builder.send().await {
        Ok(response) => response,
        Err(error) => {
            let (kind, message) = describe(&error, timeout);
            log::warn!(target: "http", "{} {} failed after {} ms: {message}", request.method, request.url, started.elapsed().as_millis());
            return Err(fail(kind, message, started, resolved));
        }
    };
    let status = response.status();
    let headers = response
        .headers()
        .iter()
        .map(|(name, value)| (name.to_string(), value.to_str().unwrap_or_default().to_string()))
        .collect();
    let body = match response.bytes().await {
        Ok(body) => body,
        Err(error) => {
            let (kind, message) = describe(&error, timeout);
            log::warn!(target: "http", "{} {} answer cut off: {message}", request.method, request.url);
            return Err(fail(kind, format!("the answer was cut off: {message}"), started, resolved));
        }
    };
    let elapsed_ms = started.elapsed().as_millis() as u64;
    log::info!(
        target: "http",
        "{} {} -> {} ({} B sent, {} B received, {} ms){}",
        request.method,
        request.url,
        status.as_u16(),
        bytes_sent,
        body.len(),
        elapsed_ms,
        resolved.as_ref().map(|r| format!(" via {r}")).unwrap_or_default()
    );
    Ok(ScreenResponse {
        status: status.as_u16(),
        status_text: status.canonical_reason().unwrap_or("").to_string(),
        headers,
        body: String::from_utf8_lossy(&body).into_owned(),
        elapsed_ms,
        bytes_sent,
        bytes_received: body.len() as u64,
        resolved,
    })
}
