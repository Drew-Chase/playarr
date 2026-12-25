use std::collections::HashMap;
use std::sync::RwLock;

use actix_web::HttpRequest;
use log::{debug, warn};
use reqwest::Client;
use serde::Serialize;
use crate::config::SharedConfig;
use crate::http_error;

const PLEX_PRODUCT: &str = "Playarr";

#[derive(Debug, Clone, Serialize)]
pub struct PlexUserInfo {
    pub user_id: i64,
    pub username: String,
    pub thumb: String,
}

#[cfg(test)]
thread_local! {
    // Tests point plex.tv requests at a mock server. Actix test services run
    // on the test's own thread, so a thread-local keeps tests apart.
    pub static PLEX_TV_URL: std::cell::RefCell<Option<String>> = const { std::cell::RefCell::new(None) };
}

/// Where plex.tv requests go.
fn plex_tv_base() -> String {
    #[cfg(test)]
    if let Some(url) = PLEX_TV_URL.with(|u| u.borrow().clone()) {
        return url;
    }
    "https://plex.tv".to_string()
}

/// Shared Plex HTTP client that adds standard headers to all requests.
pub struct PlexClient {
    pub http: Client,
    /// Like `http`, but hands redirects back instead of following them.
    http_no_redirect: Client,
    pub config: SharedConfig,
    /// Cache: user plex.tv token → resolved server access token.
    server_token_cache: RwLock<HashMap<String, String>>,
    /// Cached machineIdentifier of the configured PMS (queried once with admin token).
    machine_id_cache: RwLock<Option<String>>,
}

impl PlexClient {
    pub fn new(config: SharedConfig) -> Self {
        let http = Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .expect("Failed to create HTTP client");
        let http_no_redirect = Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("Failed to create HTTP client");
        Self {
            http,
            http_no_redirect,
            config,
            server_token_cache: RwLock::new(HashMap::new()),
            machine_id_cache: RwLock::new(None),
        }
    }

    /// Forget what was looked up for the configured server. Called when its
    /// address or token changes: both caches belong to the old one.
    pub fn forget_server(&self) {
        if let Ok(mut cache) = self.machine_id_cache.write() {
            *cache = None;
        }
        if let Ok(mut cache) = self.server_token_cache.write() {
            cache.clear();
        }
    }

    /// Look up a cached server access token, or resolve one from plex.tv.
    async fn get_or_resolve_server_token(&self, user_plex_tv_token: &str) -> Option<String> {
        // Check cache first
        if let Ok(cache) = self.server_token_cache.read()
            && let Some(token) = cache.get(user_plex_tv_token) {
                return Some(token.clone());
            }

        // Resolve from plex.tv resources API
        let token = self.resolve_server_access_token(user_plex_tv_token).await?;

        // Cache it
        if let Ok(mut cache) = self.server_token_cache.write() {
            cache.insert(user_plex_tv_token.to_string(), token.clone());
        }

        Some(token)
    }

    /// Get the base URL from config, trimming trailing slashes.
    pub(super) fn base_url(&self) -> http_error::Result<String> {
        let cfg = self.config.read().map_err(|e| color_eyre::eyre::eyre!("Lock error: {}", e))?;
        let url = cfg.plex.url.trim_end_matches('/').to_string();
        if url.is_empty() {
            return Err(http_error::Error::ServiceUnavailable(
                "Plex server URL is not configured. Go to Settings to set it up.".to_string(),
            ));
        }
        Ok(url)
    }

    /// The HTTP client that hands redirects back instead of following them.
    pub(crate) fn no_redirect(&self) -> &Client {
        &self.http_no_redirect
    }

    /// Get the auth token from config.
    pub fn token(&self) -> String {
        let cfg = self.config.read().unwrap();
        cfg.plex.token.clone()
    }

    /// Get the persistent client identifier from config.
    fn client_id(&self) -> String {
        let cfg = self.config.read().unwrap();
        cfg.plex.client_id.clone()
    }

    /// Construct a per-session Plex client identifier from a playback session ID.
    /// Falls back to the configured client_id if the session ID is absent.
    pub fn session_to_client_id(&self, session_id: Option<&str>) -> String {
        match session_id {
            Some(s) if !s.is_empty() => format!("playarr-{}", s),
            _ => self.client_id(),
        }
    }

    /// Extract the playback session client ID from the X-Playarr-Session request header.
    /// Each browser tab sends a unique session ID so that Plex treats each viewer
    /// as a separate player (preventing session conflicts).
    pub fn playback_client_id(&self, req: &HttpRequest) -> String {
        let session_id = req.headers()
            .get("X-Playarr-Session")
            .and_then(|v| v.to_str().ok());
        self.session_to_client_id(session_id)
    }

    /// Build a GET request with standard Plex headers.
    /// Token is sent as a query parameter for local Plex Media Server compatibility.
    pub fn get(&self, path: &str) -> http_error::Result<reqwest::RequestBuilder> {
        let token = self.token();
        if token.is_empty() {
            return Err(http_error::Error::Unauthorized(
                "Not authenticated with Plex. Please sign in first.".to_string(),
            ));
        }
        let url = format!("{}{}", self.base_url()?, path);
        Ok(self.http
            .get(&url)
            .header("X-Plex-Token", &token)
            .header("X-Plex-Product", PLEX_PRODUCT)
            .header("X-Plex-Client-Identifier", self.client_id())
            .header("Accept", "application/json"))
    }

    /// Build a PUT request with standard Plex headers.
    /// Token is sent as a query parameter for local Plex Media Server compatibility.
    #[allow(dead_code)]
    pub fn put(&self, path: &str) -> http_error::Result<reqwest::RequestBuilder> {
        let token = self.token();
        if token.is_empty() {
            return Err(http_error::Error::Unauthorized(
                "Not authenticated with Plex. Please sign in first.".to_string(),
            ));
        }
        let url = format!("{}{}", self.base_url()?, path);
        Ok(self.http
            .put(&url)
            .header("X-Plex-Token", &token)
            .header("X-Plex-Product", PLEX_PRODUCT)
            .header("X-Plex-Client-Identifier", self.client_id())
            .header("Accept", "application/json"))
    }

    /// Send a Plex API request and parse the JSON response.
    /// Handles non-2xx status codes with clear error messages.
    pub async fn send_json(&self, req: reqwest::RequestBuilder) -> http_error::Result<serde_json::Value> {
        let resp = req.send().await
            .map_err(|e| color_eyre::eyre::eyre!("Plex request failed: {}", e))?;

        let status = resp.status();
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return Err(http_error::Error::Unauthorized(
                "Plex rejected the auth token. Please sign in again.".to_string(),
            ));
        }

        if !status.is_success() {
            let body = resp.text().await.unwrap_or_default();
            return Err(color_eyre::eyre::eyre!(
                "Plex returned HTTP {}: {}",
                status.as_u16(),
                body.chars().take(200).collect::<String>()
            ).into());
        }

        let body: serde_json::Value = resp.json().await
            .map_err(|e| color_eyre::eyre::eyre!("Failed to parse Plex JSON response: {}", e))?;
        Ok(body)
    }

    /// Build a GET request for binary content (images, etc.) — no Accept: application/json.
    pub fn get_image(&self, path: &str) -> http_error::Result<reqwest::RequestBuilder> {
        self.get_binary(&self.http, path)
    }

    /// Like `get_image`, without following redirects: reqwest would pass the
    /// owner's token header on to wherever the redirect points.
    pub fn get_image_no_redirect(&self, path: &str) -> http_error::Result<reqwest::RequestBuilder> {
        self.get_binary(&self.http_no_redirect, path)
    }

    fn get_binary(&self, client: &Client, path: &str) -> http_error::Result<reqwest::RequestBuilder> {
        let token = self.token();
        if token.is_empty() {
            return Err(http_error::Error::Unauthorized(
                "Not authenticated with Plex. Please sign in first.".to_string(),
            ));
        }
        let url = format!("{}{}", self.base_url()?, path);
        Ok(client
            .get(&url)
            .header("X-Plex-Token", &token)
            .header("X-Plex-Product", PLEX_PRODUCT)
            .header("X-Plex-Client-Identifier", self.client_id()))
    }

    /// Extract (user_id, plex_tv_token) from the signed session cookie.
    /// Cookie format: "{user_id}:{plex_tv_token}:{server_access_token}"
    /// The plex_tv_token (2nd part) is used for plex.tv API calls (user info, etc.).
    /// Returns None for missing, unsigned, or tampered cookies.
    pub fn user_from_request(req: &HttpRequest) -> Option<(i64, String)> {
        let value = crate::auth::session::verified_value(req)?;
        let parts: Vec<&str> = value.splitn(3, ':').collect();
        if parts.len() >= 2 {
            Some((parts[0].parse::<i64>().ok()?, parts[1].to_string()))
        } else {
            None
        }
    }

    /// Extract the server access token from the signed session cookie for
    /// local PMS requests. Returns the 3rd part (server token) if present,
    /// otherwise the 2nd part (plex.tv token).
    pub fn user_token_from_request(req: &HttpRequest) -> Option<String> {
        let value = crate::auth::session::verified_value(req)?;
        let parts: Vec<&str> = value.splitn(3, ':').collect();
        match parts.len() {
            3 => Some(parts[2].to_string()),
            2 => Some(parts[1].to_string()),
            _ => None,
        }
    }

    /// A user's token, required: never substitute the admin token for a
    /// missing user token, or the request runs with admin privileges.
    fn require_user_token(user_token: &str) -> http_error::Result<String> {
        if user_token.is_empty() {
            return Err(http_error::Error::Unauthorized(
                "Not authenticated with Plex. Please sign in first.".to_string(),
            ));
        }
        Ok(user_token.to_string())
    }

    /// Build a GET request using a per-user token.
    #[allow(dead_code)]
    pub fn get_as_user(&self, path: &str, user_token: &str) -> http_error::Result<reqwest::RequestBuilder> {
        let token = Self::require_user_token(user_token)?;
        if token.is_empty() {
            return Err(http_error::Error::Unauthorized(
                "Not authenticated with Plex. Please sign in first.".to_string(),
            ));
        }
        let url = format!("{}{}", self.base_url()?, path);
        Ok(self.http
            .get(&url)
            .header("X-Plex-Token", &token)
            .header("X-Plex-Product", PLEX_PRODUCT)
            .header("X-Plex-Client-Identifier", self.client_id())
            .header("Accept", "application/json"))
    }

    /// GET a PMS endpoint as a user. On 401, retries once with the user's resolved server token.
    /// Use this for endpoints where a secondary user's token may be rejected by the PMS.
    pub async fn get_json_as_user(
        &self,
        path: &str,
        user_token: &str,
        extra_query: &[(&str, &str)],
    ) -> http_error::Result<serde_json::Value> {
        let base_url = self.base_url()?;
        let url = format!("{}{}", base_url, path);
        let client_id = self.client_id();

        let token = Self::require_user_token(user_token)?;
        if token.is_empty() {
            return Err(http_error::Error::Unauthorized(
                "Not authenticated with Plex. Please sign in first.".to_string(),
            ));
        }

        let resp = self.http.get(&url)
            .header("X-Plex-Token", token.as_str())
            .query(extra_query)
            .header("X-Plex-Product", PLEX_PRODUCT)
            .header("X-Plex-Client-Identifier", &client_id)
            .header("Accept", "application/json")
            .send().await
            .map_err(|e| color_eyre::eyre::eyre!("Plex request failed: {}", e))?;

        if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
            // First, try resolving a server-specific access token for this user.
            // The token we have may be a plex.tv token that the local PMS doesn't accept.
            if let Some(server_token) = self.get_or_resolve_server_token(&token).await
                && server_token != token {
                    debug!("Resolved server access token, retrying {} as user", path);
                    let req = self.http.get(&url)
                        .header("X-Plex-Token", server_token.as_str())
                        .query(extra_query)
                        .header("X-Plex-Product", PLEX_PRODUCT)
                        .header("X-Plex-Client-Identifier", &client_id)
                        .header("Accept", "application/json");
                    return self.send_json(req).await;
                }

            // Never retry with the admin token: that would hand this user the
            // admin's access (all libraries, other users' data).
            warn!("Plex rejected the user's token for {} and no server token could be resolved", path);
            return Err(http_error::Error::Unauthorized(
                "Plex rejected the auth token. Please sign in again.".to_string(),
            ));
        }

        if !resp.status().is_success() {
            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            return Err(color_eyre::eyre::eyre!(
                "Plex returned HTTP {}: {}",
                status.as_u16(),
                body.chars().take(200).collect::<String>()
            ).into());
        }

        resp.json().await
            .map_err(|e| color_eyre::eyre::eyre!("Failed to parse Plex JSON response: {}", e).into())
    }

    /// Internal: send a GET request to Plex with a specific client identifier,
    /// retrying once with the user's resolved server token on 401.
    async fn send_with_client_id(
        &self,
        path: &str,
        user_token: &str,
        client_id: &str,
        extra_query: &[(&str, &str)],
    ) -> http_error::Result<reqwest::Response> {
        let base_url = self.base_url()?;
        let url = format!("{}{}", base_url, path);

        let token = Self::require_user_token(user_token)?;
        if token.is_empty() {
            return Err(http_error::Error::Unauthorized(
                "Not authenticated with Plex. Please sign in first.".to_string(),
            ));
        }

        let resp = self.http.get(&url)
            .header("X-Plex-Token", token.as_str())
            .query(extra_query)
            .header("X-Plex-Product", PLEX_PRODUCT)
            .header("X-Plex-Client-Identifier", client_id)
            .header("Accept", "application/json")
            .send().await
            .map_err(|e| color_eyre::eyre::eyre!("Plex request failed: {}", e))?;

        if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
            // Try resolving the user's server-specific access token first
            if let Some(server_token) = self.get_or_resolve_server_token(&token).await
                && server_token != token {
                    debug!("Resolved server access token, retrying {} as user", path);
                    return self.http.get(&url)
                        .header("X-Plex-Token", server_token.as_str())
                        .query(extra_query)
                        .header("X-Plex-Product", PLEX_PRODUCT)
                        .header("X-Plex-Client-Identifier", client_id)
                        .header("Accept", "application/json")
                        .send().await
                        .map_err(|e| color_eyre::eyre::eyre!("Plex request failed: {}", e).into());
                }

            // Never retry with the admin token (see get_json_as_user).
            warn!("Plex rejected the user's token for {} and no server token could be resolved", path);
        }

        Ok(resp)
    }

    /// Send a GET-based PMS request as a user (see send_with_client_id).
    /// Uses the configured client_id for X-Plex-Client-Identifier.
    #[allow(dead_code)]
    pub async fn send_as_user(
        &self,
        path: &str,
        user_token: &str,
        extra_query: &[(&str, &str)],
    ) -> http_error::Result<reqwest::Response> {
        let client_id = self.client_id();
        self.send_with_client_id(path, user_token, &client_id, extra_query).await
    }

    /// Send a GET-based PMS request with a per-session client identifier.
    /// Used for playback-related endpoints (timeline, scrobble) where each
    /// browser tab needs its own Plex session identity.
    pub async fn send_for_session(
        &self,
        path: &str,
        user_token: &str,
        session_client_id: &str,
        extra_query: &[(&str, &str)],
    ) -> http_error::Result<reqwest::Response> {
        self.send_with_client_id(path, user_token, session_client_id, extra_query).await
    }

    /// Build a PUT request using a per-user token.
    pub fn put_as_user(&self, path: &str, user_token: &str) -> http_error::Result<reqwest::RequestBuilder> {
        let token = Self::require_user_token(user_token)?;
        if token.is_empty() {
            return Err(http_error::Error::Unauthorized(
                "Not authenticated with Plex. Please sign in first.".to_string(),
            ));
        }
        let url = format!("{}{}", self.base_url()?, path);
        Ok(self.http
            .put(&url)
            .header("X-Plex-Token", &token)
            .header("X-Plex-Product", PLEX_PRODUCT)
            .header("X-Plex-Client-Identifier", self.client_id())
            .header("Accept", "application/json"))
    }

    /// Read a Plex mutation response. Plex answers many PUT/POST/DELETE calls
    /// with an empty body, so an empty or non-JSON body becomes `null`.
    async fn read_mutation_response(
        resp: reqwest::Response,
    ) -> http_error::Result<serde_json::Value> {
        let status = resp.status();
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return Err(http_error::Error::Unauthorized(
                "Plex rejected the auth token. Please sign in again.".to_string(),
            ));
        }
        if status == reqwest::StatusCode::NOT_FOUND {
            return Err(http_error::Error::NotFound(
                "Plex could not find that item".to_string(),
            ));
        }
        let body = resp
            .text()
            .await
            .map_err(|e| color_eyre::eyre::eyre!("Failed to read Plex response: {}", e))?;
        if !status.is_success() {
            return Err(http_error::Error::UpstreamError(format!(
                "Plex returned HTTP {}: {}",
                status.as_u16(),
                body.chars().take(200).collect::<String>()
            )));
        }
        Ok(serde_json::from_str(&body).unwrap_or(serde_json::Value::Null))
    }

    /// Send a PUT/POST/DELETE to the PMS as the signed-in user. On 401 it
    /// retries once with the user's resolved server token, like
    /// `get_json_as_user`, and never falls back to the admin token.
    pub async fn send_as_user_method(
        &self,
        method: reqwest::Method,
        path: &str,
        user_token: &str,
        query: &[(&str, &str)],
    ) -> http_error::Result<serde_json::Value> {
        let token = Self::require_user_token(user_token)?;
        let url = format!("{}{}", self.base_url()?, path);
        let client_id = self.client_id();
        let build = |token: &str| {
            self.http
                .request(method.clone(), &url)
                .header("X-Plex-Token", token)
                .header("X-Plex-Product", PLEX_PRODUCT)
                .header("X-Plex-Client-Identifier", &client_id)
                .header("Accept", "application/json")
                .query(query)
        };

        let resp = build(&token)
            .send()
            .await
            .map_err(|e| color_eyre::eyre::eyre!("Plex request failed: {}", e))?;
        if resp.status() == reqwest::StatusCode::UNAUTHORIZED
            && let Some(server_token) = self.get_or_resolve_server_token(&token).await
            && server_token != token
        {
            debug!(
                "Resolved server access token, retrying {} {} as user",
                method, path
            );
            let resp = build(&server_token)
                .send()
                .await
                .map_err(|e| color_eyre::eyre::eyre!("Plex request failed: {}", e))?;
            return Self::read_mutation_response(resp).await;
        }
        Self::read_mutation_response(resp).await
    }

    /// Send a request to the PMS with the admin token. Callers must have
    /// checked `require_admin` first. `body` is raw bytes with a content type,
    /// used for artwork uploads.
    pub async fn send_admin(
        &self,
        method: reqwest::Method,
        path: &str,
        query: &[(&str, &str)],
        body: Option<(Vec<u8>, String)>,
    ) -> http_error::Result<serde_json::Value> {
        let token = self.token();
        if token.is_empty() {
            return Err(http_error::Error::Unauthorized(
                "Not authenticated with Plex. Please sign in first.".to_string(),
            ));
        }
        let url = format!("{}{}", self.base_url()?, path);
        let mut req = self
            .http
            .request(method, &url)
            .header("X-Plex-Token", &token)
            .header("X-Plex-Product", PLEX_PRODUCT)
            .header("X-Plex-Client-Identifier", self.client_id())
            .header("Accept", "application/json")
            .query(query);
        if let Some((bytes, content_type)) = body {
            req = req.header("Content-Type", content_type).body(bytes);
        }
        let resp = req
            .send()
            .await
            .map_err(|e| color_eyre::eyre::eyre!("Plex request failed: {}", e))?;
        Self::read_mutation_response(resp).await
    }

    /// Build the `server://` URI Plex uses to reference library items when
    /// creating or adding to playlists and collections.
    pub async fn library_items_uri(&self, rating_keys: &[String]) -> http_error::Result<String> {
        let machine_id = self.get_server_machine_id().await.ok_or_else(|| {
            http_error::Error::ServiceUnavailable(
                "Could not read the Plex server's identifier".to_string(),
            )
        })?;
        Ok(format!(
            "server://{}/com.plexapp.plugins.library/library/metadata/{}",
            machine_id,
            rating_keys.join(",")
        ))
    }

    /// Build any request to plex.tv. Callers set `Accept` themselves.
    pub fn plex_tv_request(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        self.http
            .request(method, format!("{}{}", plex_tv_base(), path))
            .header("X-Plex-Product", PLEX_PRODUCT)
            .header("X-Plex-Client-Identifier", self.client_id())
    }

    /// Build a request to plex.tv (for auth).
    pub fn plex_tv_post(&self, path: &str) -> reqwest::RequestBuilder {
        let url = format!("{}{}", plex_tv_base(), path);
        self.http
            .post(&url)
            .header("X-Plex-Product", PLEX_PRODUCT)
            .header("X-Plex-Client-Identifier", self.client_id())
            .header("Accept", "application/json")
    }

    /// Build a GET request to plex.tv (for auth polling).
    pub fn plex_tv_get(&self, path: &str) -> reqwest::RequestBuilder {
        let url = format!("{}{}", plex_tv_base(), path);
        self.http
            .get(&url)
            .header("X-Plex-Product", PLEX_PRODUCT)
            .header("X-Plex-Client-Identifier", self.client_id())
            .header("Accept", "application/json")
    }

    /// Fetch user info from plex.tv using their auth token.
    pub async fn fetch_user_info(&self, user_token: &str) -> http_error::Result<PlexUserInfo> {
        let resp = self.plex_tv_get("/api/v2/user")
            .header("X-Plex-Token", user_token)
            .send()
            .await
            .map_err(|e| color_eyre::eyre::eyre!("Failed to fetch user info: {}", e))?;

        if !resp.status().is_success() {
            return Err(http_error::Error::Unauthorized(
                "Failed to authenticate with Plex".to_string(),
            ));
        }

        let body: serde_json::Value = resp.json().await
            .map_err(|e| color_eyre::eyre::eyre!("Failed to parse user info: {}", e))?;

        Ok(PlexUserInfo {
            user_id: body["id"].as_i64().unwrap_or(0),
            username: body["username"].as_str()
                .or(body["title"].as_str())
                .unwrap_or("Unknown")
                .to_string(),
            thumb: body["thumb"].as_str().unwrap_or("").to_string(),
        })
    }

    /// Get the machineIdentifier of the configured PMS, cached after first call.
    pub async fn get_server_machine_id(&self) -> Option<String> {
        // Check cache
        if let Ok(cache) = self.machine_id_cache.read()
            && let Some(ref id) = *cache {
                return Some(id.clone());
            }

        // Query the PMS root with the admin token
        let token = self.token();
        if token.is_empty() {
            return None;
        }
        let base_url = self.base_url().ok()?;
        let resp = self.http.get(&base_url)
            .header("X-Plex-Token", token.as_str())
            .header("Accept", "application/json")
            .send().await.ok()?;

        if !resp.status().is_success() {
            warn!("Failed to query PMS for machineIdentifier: HTTP {}", resp.status());
            return None;
        }

        let body: serde_json::Value = resp.json().await.ok()?;
        let id = body["MediaContainer"]["machineIdentifier"].as_str()?.to_string();
        debug!("PMS machineIdentifier: {}", id);

        // Cache it
        if let Ok(mut cache) = self.machine_id_cache.write() {
            *cache = Some(id.clone());
        }

        Some(id)
    }

    /// Resolve a server-specific access token for a shared (non-admin) user.
    /// Queries the local PMS for its machineIdentifier, then queries plex.tv
    /// /api/v2/resources to find the matching server and its accessToken.
    pub async fn resolve_server_access_token(&self, user_plex_tv_token: &str) -> Option<String> {
        let machine_id = self.get_server_machine_id().await;

        let resp = self.plex_tv_get("/api/v2/resources")
            .header("X-Plex-Token", user_plex_tv_token)
            .query(&[("includeHttps", "1"), ("includeRelay", "1")])
            .send()
            .await
            .ok()?;

        if !resp.status().is_success() {
            warn!("plex.tv resources API returned {}", resp.status());
            return None;
        }

        let resources: Vec<serde_json::Value> = resp.json().await.ok()?;

        let servers: Vec<&serde_json::Value> = resources.iter()
            .filter(|r| r["provides"].as_str().unwrap_or("").contains("server"))
            .collect();

        debug!("User has access to {} server(s) on plex.tv", servers.len());

        // Match by machineIdentifier (most reliable)
        if let Some(ref mid) = machine_id {
            for server in &servers {
                if server["clientIdentifier"].as_str() == Some(mid.as_str()) {
                    let token = server["accessToken"].as_str().map(|s| s.to_string());
                    debug!("Matched server by machineIdentifier {}, token present: {}", mid, token.is_some());
                    return token;
                }
            }
            warn!("No server matched machineIdentifier {}", mid);
        }

        // Fallback: if the user has access to exactly one server, use that
        if servers.len() == 1 {
            debug!("Single server fallback");
            return servers[0]["accessToken"].as_str().map(|s| s.to_string());
        }

        None
    }
}
