use actix_web::http::StatusCode;
use actix_web::{HttpResponse, ResponseError};

#[allow(clippy::enum_variant_names)]
#[derive(thiserror::Error, Debug)]
pub enum Error {
    #[error("an unspecified internal error occurred: {0}")]
    InternalError(#[from] color_eyre::eyre::Report),

    #[error("bad request: {0}")]
    BadRequest(String),

    #[error("not found: {0}")]
    NotFound(String),

    #[error("unauthorized: {0}")]
    Unauthorized(String),

    #[error("forbidden: {0}")]
    Forbidden(String),

    #[error("{0}")]
    Conflict(String),

    #[error("service unavailable: {0}")]
    ServiceUnavailable(String),

    #[error("upstream error: {0}")]
    UpstreamError(String),

    #[error("too many requests: {0}")]
    TooManyRequests(String),
}

impl ResponseError for Error {
    fn status_code(&self) -> StatusCode {
        match &self {
            Self::InternalError(_) => StatusCode::INTERNAL_SERVER_ERROR,
            Self::BadRequest(_) => StatusCode::BAD_REQUEST,
            Self::NotFound(_) => StatusCode::NOT_FOUND,
            Self::Unauthorized(_) => StatusCode::UNAUTHORIZED,
            Self::Forbidden(_) => StatusCode::FORBIDDEN,
            Self::Conflict(_) => StatusCode::CONFLICT,
            Self::ServiceUnavailable(_) => StatusCode::SERVICE_UNAVAILABLE,
            Self::UpstreamError(_) => StatusCode::BAD_GATEWAY,
            Self::TooManyRequests(_) => StatusCode::TOO_MANY_REQUESTS,
        }
    }

    fn error_response(&self) -> HttpResponse {
        HttpResponse::build(self.status_code()).json(serde_json::json!({
            "error": scrub_secrets(&self.to_string()),
            "status": self.status_code().as_u16()
        }))
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// Redact credentials that upstream errors can carry in URLs: token/API-key
/// query parameters, calendar feed links and `user:pass@` userinfo. Used on
/// every error response and log line, as a safety net for call sites that
/// format a `reqwest::Error` (whose Display includes the URL).
pub fn scrub_secrets(text: &str) -> String {
    const KEYS: &[&str] = &["x-plex-token=", "apikey=", "api_key=", "nzbkey=", "token=", "password=", "/ical/"];
    let mut out = text.to_string();

    for key in KEYS {
        let mut from = 0;
        while let Some(pos) = out[from..].to_ascii_lowercase().find(key) {
            let start = from + pos + key.len();
            let end = out[start..]
                .find(['&', ' ', ')', '"', '\'', '\n', '>', ','])
                .map_or(out.len(), |i| start + i);
            from = start;
            if end > start {
                out.replace_range(start..end, "REDACTED");
                from += "REDACTED".len();
            }
        }
    }

    // scheme://user:pass@host → scheme://REDACTED@host
    let mut from = 0;
    while let Some(pos) = out[from..].find("://") {
        let start = from + pos + 3;
        let authority_end = out[start..]
            .find(['/', ' ', '?', '#', '"', '\n'])
            .map_or(out.len(), |i| start + i);
        if let Some(at) = out[start..authority_end].rfind('@') {
            out.replace_range(start..start + at, "REDACTED");
            from = start + "REDACTED@".len();
        } else {
            from = authority_end;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::scrub_secrets;

    #[test]
    fn scrubs_tokens_keys_and_userinfo() {
        let msg = "error sending request for url (http://plex:32400/video/:/transcode/universal/start.m3u8?path=%2Flibrary&X-Plex-Token=abc123&session=x)";
        let out = scrub_secrets(msg);
        assert!(!out.contains("abc123"), "{out}");
        assert!(out.contains("X-Plex-Token=REDACTED&session=x"), "{out}");

        let out = scrub_secrets("http://sab:8080/api?mode=queue&apikey=deadbeef failed");
        assert_eq!(out, "http://sab:8080/api?mode=queue&apikey=REDACTED failed");

        let out = scrub_secrets("url (http://admin:hunter2@nzbget:6789/jsonrpc)");
        assert_eq!(out, "url (http://REDACTED@nzbget:6789/jsonrpc)");

        assert_eq!(scrub_secrets("plain message"), "plain message");
        assert_eq!(scrub_secrets("api_key="), "api_key=");
        // An empty value, with a character of several bytes or another secret after it
        assert_eq!(scrub_secrets("api_key=&é漢字é漢字"), "api_key=&é漢字é漢字");
        assert_eq!(scrub_secrets("token= apikey=abc"), "token= apikey=REDACTED");
        assert_eq!(scrub_secrets("nzbkey=abc&mode=queue"), "nzbkey=REDACTED&mode=queue");
        assert_eq!(scrub_secrets("\"GET /ical/s3cret.ics HTTP/1.1\" 200"), "\"GET /ical/REDACTED HTTP/1.1\" 200");
    }
}
