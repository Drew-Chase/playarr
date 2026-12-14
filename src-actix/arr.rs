//! Routes Sonarr and Radarr share: queue actions, Wanted lists, tags and
//! deleting a series or movie. Both speak the same v3 API, so each route is
//! written once and registered in the `/sonarr` and `/radarr` scopes.
//!
//! Actions that remove downloads or files, or change what the arr grabs, are
//! limited to the Plex server owner.

use actix_web::{HttpRequest, HttpResponse, guard, web};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::http_error::{Error, Result};
use crate::plex::client::PlexClient;
use crate::radarr::client::RadarrClient;
use crate::sonarr::client::SonarrClient;

pub trait Arr: Send + Sync + 'static {
    /// Shown in error messages.
    const NAME: &'static str;
    /// The library resource: `/series` or `/movie`.
    const MEDIA: &'static str;
    /// Delete's "don't add this again from import lists" parameter.
    const EXCLUSION_PARAM: &'static str;
    /// Extra query parameters for the Wanted lists.
    const WANTED_EXTRA: &'static [(&'static str, &'static str)];
    fn request(&self, method: Method, path: &str) -> reqwest::RequestBuilder;
}

impl Arr for SonarrClient {
    const NAME: &'static str = "Sonarr";
    const MEDIA: &'static str = "/series";
    const EXCLUSION_PARAM: &'static str = "addImportListExclusion";
    const WANTED_EXTRA: &'static [(&'static str, &'static str)] = &[("includeSeries", "true"), ("includeEpisodeFile", "true")];
    fn request(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        SonarrClient::request(self, method, path)
    }
}

impl Arr for RadarrClient {
    const NAME: &'static str = "Radarr";
    const MEDIA: &'static str = "/movie";
    const EXCLUSION_PARAM: &'static str = "addImportExclusion";
    const WANTED_EXTRA: &'static [(&'static str, &'static str)] = &[];
    fn request(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        RadarrClient::request(self, method, path)
    }
}

/// The arr's own explanation of a failed request: `{message}` or a list of
/// validation failures (`[{errorMessage}]`).
fn arr_message(body: &Value) -> Option<String> {
    if let Some(message) = body["message"].as_str() {
        return Some(message.to_string());
    }
    if let Some(list) = body.as_array() {
        let messages: Vec<&str> = list
            .iter()
            .filter_map(|e| e["errorMessage"].as_str())
            .collect();
        if !messages.is_empty() {
            return Some(messages.join("; "));
        }
    }
    body.as_str().map(|s| s.chars().take(300).collect())
}

/// Send a request and pass the arr's JSON back, mapping failures onto the
/// API's error shape. An empty success body becomes `{"success": true}`.
pub async fn forward<C: Arr>(request: reqwest::RequestBuilder) -> Result<HttpResponse> {
    let resp = request
        .send()
        .await
        .map_err(|e| Error::ServiceUnavailable(format!("{} is unreachable: {e}", C::NAME)))?;
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| color_eyre::eyre::eyre!("Failed to read the {} response: {e}", C::NAME))?;
    let body: Value = if text.trim().is_empty() {
        Value::Null
    } else {
        serde_json::from_str(&text).unwrap_or(Value::String(text))
    };
    if status.is_success() {
        return Ok(HttpResponse::Ok().json(if body.is_null() {
            json!({ "success": true })
        } else {
            body
        }));
    }
    let message = arr_message(&body).unwrap_or_else(|| status.to_string());
    Err(match status.as_u16() {
        401 | 403 => Error::ServiceUnavailable(format!("{} rejected the API key", C::NAME)),
        404 => Error::NotFound(format!("{}: {message}", C::NAME)),
        400..=499 => Error::BadRequest(format!("{}: {message}", C::NAME)),
        _ => Error::UpstreamError(format!("{}: {message}", C::NAME)),
    })
}

fn flag(value: bool) -> &'static str {
    if value { "true" } else { "false" }
}

/* Queue ─────────────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct QueueRemove {
    remove_from_client: Option<bool>,
    blocklist: Option<bool>,
    skip_redownload: Option<bool>,
}

/// Remove a queue item. By default it is also removed from the download
/// client; `blocklist` stops the release being grabbed again, and unless
/// `skipRedownload` is set the arr then searches for a replacement.
async fn remove_queue<C: Arr>(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    arr: web::Data<C>,
    path: web::Path<u64>,
    query: web::Query<QueueRemove>,
) -> Result<HttpResponse> {
    plex.require_admin(&req)?;
    let id = path.into_inner();
    let request = arr
        .request(Method::DELETE, &format!("/queue/{id}"))
        .query(&[
            (
                "removeFromClient",
                flag(query.remove_from_client.unwrap_or(true)),
            ),
            ("blocklist", flag(query.blocklist.unwrap_or(false))),
            (
                "skipRedownload",
                flag(query.skip_redownload.unwrap_or(false)),
            ),
        ]);
    forward::<C>(request).await
}

/// Send a pending (delayed) release to the download client now.
async fn grab_queue<C: Arr>(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    arr: web::Data<C>,
    path: web::Path<u64>,
) -> Result<HttpResponse> {
    plex.require_admin(&req)?;
    let id = path.into_inner();
    forward::<C>(arr.request(Method::POST, &format!("/queue/grab/{id}"))).await
}

/* Wanted ────────────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WantedQuery {
    page: Option<u32>,
    page_size: Option<u32>,
    monitored: Option<bool>,
    sort_key: Option<String>,
    sort_direction: Option<String>,
}

/// `missing` (no file) or `cutoff` (a file below the profile's cutoff), paged.
async fn wanted<C: Arr>(
    arr: web::Data<C>,
    path: web::Path<String>,
    query: web::Query<WantedQuery>,
) -> Result<HttpResponse> {
    let list = path.into_inner();
    if list != "missing" && list != "cutoff" {
        return Err(Error::NotFound(format!("No wanted list '{list}'")));
    }
    let page = query.page.unwrap_or(1).max(1).to_string();
    let page_size = query.page_size.unwrap_or(25).clamp(1, 200).to_string();
    let sort_key = query
        .sort_key
        .as_deref()
        .unwrap_or(if C::MEDIA == "/series" {
            "airDateUtc"
        } else {
            "movieMetadata.sortTitle"
        });
    if sort_key.len() > 64
        || !sort_key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.')
    {
        return Err(Error::BadRequest("Invalid sort key".to_string()));
    }
    let sort_direction = match query.sort_direction.as_deref() {
        None | Some("descending") => "descending",
        Some("ascending") => "ascending",
        Some(_) => return Err(Error::BadRequest("Invalid sort direction".to_string())),
    };
    let mut params = vec![
        ("page", page.as_str()),
        ("pageSize", page_size.as_str()),
        ("sortKey", sort_key),
        ("sortDirection", sort_direction),
        ("monitored", flag(query.monitored.unwrap_or(true))),
    ];
    params.extend_from_slice(C::WANTED_EXTRA);
    forward::<C>(
        arr.request(Method::GET, &format!("/wanted/{list}"))
            .query(&params),
    )
    .await
}

/* Tags ──────────────────────────────────────────────────────────────────── */

async fn list_tags<C: Arr>(arr: web::Data<C>) -> Result<HttpResponse> {
    forward::<C>(arr.request(Method::GET, "/tag")).await
}

#[derive(Deserialize)]
struct NewTag {
    label: String,
}

/// The arrs accept lowercase letters, digits and dashes in tag labels.
fn tag_label(label: &str) -> Result<String> {
    let label = label.trim().to_lowercase().replace(' ', "-");
    if label.is_empty()
        || label.len() > 64
        || !label
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    {
        return Err(Error::BadRequest(
            "Tags may use letters, digits and dashes".to_string(),
        ));
    }
    Ok(label)
}

async fn create_tag<C: Arr>(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    arr: web::Data<C>,
    body: web::Json<NewTag>,
) -> Result<HttpResponse> {
    plex.require_admin(&req)?;
    let label = tag_label(&body.label)?;
    forward::<C>(
        arr.request(Method::POST, "/tag")
            .json(&json!({ "label": label })),
    )
    .await
}

/* Delete a series or movie ──────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeleteMedia {
    delete_files: Option<bool>,
    add_exclusion: Option<bool>,
}

async fn delete_media<C: Arr>(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    arr: web::Data<C>,
    path: web::Path<u64>,
    query: web::Query<DeleteMedia>,
) -> Result<HttpResponse> {
    plex.require_admin(&req)?;
    let id = path.into_inner();
    let request = arr
        .request(Method::DELETE, &format!("{}/{id}", C::MEDIA))
        .query(&[
            ("deleteFiles", flag(query.delete_files.unwrap_or(false))),
            (
                C::EXCLUSION_PARAM,
                flag(query.add_exclusion.unwrap_or(false)),
            ),
        ]);
    forward::<C>(request).await
}

/// Register the shared routes. Call it after the app's own `configure`, so
/// `GET`/`PUT {MEDIA}/{id}` keep their handlers; each resource here is guarded
/// by method so other methods fall through.
pub fn configure<C: Arr>(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::resource("/queue/grab/{id}")
            .guard(guard::Post())
            .to(grab_queue::<C>),
    )
    .service(
        web::resource("/queue/{id}")
            .guard(guard::Delete())
            .to(remove_queue::<C>),
    )
    .service(
        web::resource("/wanted/{list}")
            .guard(guard::Get())
            .to(wanted::<C>),
    )
    .service(
        web::resource("/tag")
            .route(web::get().to(list_tags::<C>))
            .route(web::post().to(create_tag::<C>)),
    )
    .service(
        web::resource(format!("{}/{{id}}", C::MEDIA))
            .guard(guard::Delete())
            .to(delete_media::<C>),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arr_errors_are_read_from_either_shape() {
        assert_eq!(
            arr_message(&json!({"message": "Not found"})).as_deref(),
            Some("Not found")
        );
        assert_eq!(
            arr_message(
                &json!([{"errorMessage": "Path is required"}, {"errorMessage": "Bad root"}])
            )
            .as_deref(),
            Some("Path is required; Bad root")
        );
        assert_eq!(arr_message(&json!(null)), None);
    }

    #[test]
    fn tag_labels_are_normalized() {
        assert_eq!(tag_label(" 4K Remux ").unwrap(), "4k-remux");
        assert!(tag_label("").is_err());
        assert!(tag_label("a/b").is_err());
    }
}
