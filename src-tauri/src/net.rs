//! Proxied network access for plugins (`net.fetch`).
//!
//! The TypeScript host checks the plugin's manifest whitelist before calling
//! `plugin_fetch`; this side re-checks it and enforces scheme, method, timeout
//! and response-size limits, so a compromised renderer cannot widen the rules.

use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;

use reqwest::redirect::Policy;
use reqwest::{Client, Method};
use serde::{Deserialize, Serialize};

const MAX_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
const MAX_REQUEST_BODY_CHARS: usize = 512_000;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// Non-streaming LLM replies can be slow; keep the total budget generous.
const TOTAL_TIMEOUT: Duration = Duration::from_secs(120);

fn client() -> &'static Client {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        Client::builder()
            .user_agent("vinepalmapet-plugin/1.0")
            // Redirects could land on a host outside the whitelist, so report
            // 3xx back to the plugin instead of following them.
            .redirect(Policy::none())
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(TOTAL_TIMEOUT)
            .build()
            .expect("failed to build the HTTP client")
    })
}

fn host_allowed(host: &str, allowed: &[String]) -> bool {
    for pattern in allowed {
        if pattern == "*" {
            return true;
        }
        if let Some(suffix) = pattern.strip_prefix("*.") {
            let suffix = format!(".{}", suffix.to_lowercase());
            if host.len() > suffix.len() && host.to_lowercase().ends_with(&suffix) {
                return true;
            }
        } else if pattern.eq_ignore_ascii_case(host) {
            return true;
        }
    }
    false
}

fn valid_header_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-')
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginFetchRequest {
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
}

#[derive(Serialize)]
pub struct PluginFetchResponse {
    status: u16,
    headers: HashMap<String, String>,
    body: String,
}

#[tauri::command]
pub async fn plugin_fetch(
    request: PluginFetchRequest,
    allowed_hosts: Vec<String>,
) -> Result<PluginFetchResponse, String> {
    let url = reqwest::Url::parse(&request.url).map_err(|err| format!("url 不合法：{err}"))?;
    if url.scheme() != "http" && url.scheme() != "https" {
        return Err("只支持 http/https 请求".to_string());
    }
    let host = url
        .host_str()
        .ok_or_else(|| "url 缺少主机名".to_string())?
        .to_lowercase();
    if !host_allowed(&host, &allowed_hosts) {
        return Err(format!("域名 {host} 不在插件的 net 白名单内"));
    }

    let method_name = request.method.unwrap_or_else(|| "GET".to_string());
    let method = Method::from_bytes(method_name.to_uppercase().as_bytes())
        .map_err(|err| format!("不支持的请求方法：{err}"))?;
    if !matches!(
        method,
        Method::GET | Method::POST | Method::PUT | Method::PATCH | Method::DELETE | Method::HEAD
    ) {
        return Err(format!("不支持的请求方法：{method_name}"));
    }

    let mut outgoing = client().request(method, url);
    if let Some(headers) = &request.headers {
        for (name, value) in headers.iter().take(32) {
            if !valid_header_name(name) {
                return Err(format!("请求头不合法：{name}"));
            }
            outgoing = outgoing.header(name.as_str(), value);
        }
    }
    if let Some(body) = &request.body {
        if body.chars().count() > MAX_REQUEST_BODY_CHARS {
            return Err("请求体过大".to_string());
        }
        outgoing = outgoing.body(body.clone());
    }

    let response = outgoing
        .send()
        .await
        .map_err(|err| format!("请求失败：{err}"))?;
    let status = response.status().as_u16();

    let mut headers = HashMap::new();
    for (name, value) in response.headers() {
        headers.insert(
            name.as_str().to_string(),
            value.to_str().unwrap_or_default().to_string(),
        );
    }

    let mut bytes: Vec<u8> = Vec::new();
    let mut response = response;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| format!("读取响应失败：{err}"))?
    {
        if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES {
            return Err("响应超过大小限制（8 MB）".to_string());
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = String::from_utf8_lossy(&bytes).into_owned();

    Ok(PluginFetchResponse {
        status,
        headers,
        body,
    })
}
