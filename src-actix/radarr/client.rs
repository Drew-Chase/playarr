use reqwest::Client;
use crate::config::SharedConfig;

pub struct RadarrClient {
    pub http: Client,
    pub config: SharedConfig,
}

impl RadarrClient {
    pub fn new(config: SharedConfig) -> Self {
        let http = Client::builder()
            .timeout(std::time::Duration::from_secs(120))
            .build()
            .expect("Failed to create HTTP client");
        Self { http, config }
    }

    fn base_url(&self) -> String {
        let cfg = self.config.read().unwrap();
        cfg.radarr.url.trim_end_matches('/').to_string()
    }

    fn api_key(&self) -> String {
        let cfg = self.config.read().unwrap();
        cfg.radarr.api_key.clone()
    }

    pub fn get(&self, path: &str) -> reqwest::RequestBuilder {
        let url = format!("{}/api/v3{}", self.base_url(), path);
        self.http
            .get(&url)
            .header("X-Api-Key", self.api_key())
    }

    pub fn post(&self, path: &str) -> reqwest::RequestBuilder {
        let url = format!("{}/api/v3{}", self.base_url(), path);
        self.http
            .post(&url)
            .header("X-Api-Key", self.api_key())
            .header("Content-Type", "application/json")
    }

    /// Runs a named command on the arr (e.g. `RefreshMonitoredDownloads`).
    pub async fn command(&self, name: &str) -> Result<(), reqwest::Error> {
        self.post("/command")
            .json(&serde_json::json!({ "name": name }))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    /// Any method against `/api/v3{path}`, with the API key.
    pub fn request(&self, method: reqwest::Method, path: &str) -> reqwest::RequestBuilder {
        let url = format!("{}/api/v3{}", self.base_url(), path);
        self.http
            .request(method, &url)
            .header("X-Api-Key", self.api_key())
    }

    pub fn put(&self, path: &str) -> reqwest::RequestBuilder {
        let url = format!("{}/api/v3{}", self.base_url(), path);
        self.http
            .put(&url)
            .header("X-Api-Key", self.api_key())
            .header("Content-Type", "application/json")
    }
}
