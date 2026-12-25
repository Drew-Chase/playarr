//! Routes Sonarr and Radarr share: queue actions, Wanted lists, tags and
//! deleting a series or movie. Both speak the same v3 API, so each route is
//! written once and registered in the `/sonarr` and `/radarr` scopes.
//!
//! Actions that remove downloads or files, or change what the arr grabs, are
//! limited to the Plex server owner.

pub mod library;
pub mod settings;
pub mod system;

use actix_web::{HttpRequest, HttpResponse, guard, web};
use log::info;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

use crate::http_error::{Error, Result};
use crate::radarr::client::RadarrClient;
use crate::sonarr::client::SonarrClient;

pub trait Arr: Send + Sync + 'static {
    /// Shown in error messages.
    const NAME: &'static str;
    /// The library resource: `/series` or `/movie`.
    const MEDIA: &'static str;
    /// Its files' resource, and the field listing them in bulk requests.
    const FILE: &'static str;
    const FILE_IDS: &'static str;
    /// Delete's "don't add this again from import lists" parameter.
    const EXCLUSION_PARAM: &'static str;
    /// Extra query parameters for the Wanted lists.
    const WANTED_EXTRA: &'static [(&'static str, &'static str)];
    /// Extra query parameters for history, so records carry their series,
    /// episode or movie.
    const HISTORY_EXTRA: &'static [(&'static str, &'static str)];
    /// History's filter by series or movie (`seriesIds` or `movieIds`), and
    /// manual import's (`seriesId` or `movieId`).
    const HISTORY_MEDIA_PARAM: &'static str;
    const IMPORT_MEDIA_PARAM: &'static str;
    /// History event types counted as imports: Sonarr also has
    /// SeriesFolderImported (2) beside DownloadFolderImported (3).
    const IMPORTED_EVENTS: &'static [&'static str];
    fn request(&self, method: Method, path: &str) -> reqwest::RequestBuilder;
}

impl Arr for SonarrClient {
    const NAME: &'static str = "Sonarr";
    const MEDIA: &'static str = "/series";
    const FILE: &'static str = "/episodefile";
    const FILE_IDS: &'static str = "episodeFileIds";
    const EXCLUSION_PARAM: &'static str = "addImportListExclusion";
    const WANTED_EXTRA: &'static [(&'static str, &'static str)] =
        &[("includeSeries", "true"), ("includeEpisodeFile", "true")];
    const HISTORY_EXTRA: &'static [(&'static str, &'static str)] =
        &[("includeSeries", "true"), ("includeEpisode", "true")];
    const HISTORY_MEDIA_PARAM: &'static str = "seriesIds";
    const IMPORT_MEDIA_PARAM: &'static str = "seriesId";
    const IMPORTED_EVENTS: &'static [&'static str] = &["2", "3"];
    fn request(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        SonarrClient::request(self, method, path)
    }
}

impl Arr for RadarrClient {
    const NAME: &'static str = "Radarr";
    const MEDIA: &'static str = "/movie";
    const FILE: &'static str = "/moviefile";
    const FILE_IDS: &'static str = "movieFileIds";
    const EXCLUSION_PARAM: &'static str = "addImportExclusion";
    const WANTED_EXTRA: &'static [(&'static str, &'static str)] = &[];
    const HISTORY_EXTRA: &'static [(&'static str, &'static str)] = &[("includeMovie", "true")];
    const HISTORY_MEDIA_PARAM: &'static str = "movieIds";
    const IMPORT_MEDIA_PARAM: &'static str = "movieId";
    const IMPORTED_EVENTS: &'static [&'static str] = &["3"];
    fn request(&self, method: Method, path: &str) -> reqwest::RequestBuilder {
        RadarrClient::request(self, method, path)
    }
}

/// The arr's own explanation of a failed request: `{message}` or a list of
/// validation failures (`[{errorMessage}]`).
pub(crate) fn arr_message(body: &Value) -> Option<String> {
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

/// Send a request and pass the arr's JSON back. An empty success body becomes
/// `{"success": true}`.
pub async fn forward<C: Arr>(request: reqwest::RequestBuilder) -> Result<HttpResponse> {
    let body = call::<C>(request).await?;
    Ok(HttpResponse::Ok().json(if body.is_null() {
        json!({ "success": true })
    } else {
        body
    }))
}

/// Send a request and return the arr's JSON (null when it answers nothing),
/// mapping failures onto the API's error shape.
pub async fn call<C: Arr>(request: reqwest::RequestBuilder) -> Result<Value> {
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
        return Ok(body);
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
    arr: web::Data<C>,
    path: web::Path<u64>,
    query: web::Query<QueueRemove>,
) -> Result<HttpResponse> {
    crate::users::require(&req, crate::users::Permission::ArrManage).await?;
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
    arr: web::Data<C>,
    path: web::Path<u64>,
) -> Result<HttpResponse> {
    crate::users::require(&req, crate::users::Permission::ArrManage).await?;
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
    req: actix_web::HttpRequest,
    arr: web::Data<C>,
    path: web::Path<String>,
    query: web::Query<WantedQuery>,
) -> Result<HttpResponse> {
    crate::users::require(&req, crate::users::Permission::ActivityView).await?;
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
    arr: web::Data<C>,
    body: web::Json<NewTag>,
) -> Result<HttpResponse> {
    crate::users::require(&req, crate::users::Permission::ArrManage).await?;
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
    arr: web::Data<C>,
    path: web::Path<u64>,
    query: web::Query<DeleteMedia>,
) -> Result<HttpResponse> {
    crate::users::require(&req, crate::users::Permission::ArrManage).await?;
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

/* History ─────────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistoryQuery {
    page: Option<u32>,
    page_size: Option<u32>,
    /// grabbed, imported or failed; anything else lists every event.
    event: Option<String>,
    /// Only this series or movie.
    media_id: Option<u64>,
    /// Only this episode (Sonarr).
    episode_id: Option<u64>,
}

/// The arr's numeric event types for a filter name. Grabbed (1),
/// DownloadFolderImported (3) and DownloadFailed (4) are the same in both.
fn event_types<C: Arr>(event: Option<&str>) -> Result<&'static [&'static str]> {
    Ok(match event.unwrap_or("all") {
        "all" | "" => &[],
        "grabbed" => &["1"],
        "imported" => C::IMPORTED_EVENTS,
        "failed" => &["4"],
        other => {
            return Err(Error::BadRequest(format!(
                "Unknown history filter {other:?}"
            )));
        }
    })
}

/// Grabs, imports, failures, deletions and renames, newest first.
async fn history<C: Arr>(
    req: actix_web::HttpRequest,
    arr: web::Data<C>,
    query: web::Query<HistoryQuery>,
) -> Result<HttpResponse> {
    crate::users::require(&req, crate::users::Permission::ActivityView).await?;
    let page = query.page.unwrap_or(1).max(1).to_string();
    let page_size = query.page_size.unwrap_or(25).clamp(1, 200).to_string();
    let media_id = query.media_id.map(|id| id.to_string());
    let episode_id = query.episode_id.map(|id| id.to_string());
    let mut params: Vec<(&str, &str)> = vec![
        ("page", page.as_str()),
        ("pageSize", page_size.as_str()),
        ("sortKey", "date"),
        ("sortDirection", "descending"),
    ];
    params.extend(
        event_types::<C>(query.event.as_deref())?
            .iter()
            .map(|t| ("eventType", *t)),
    );
    if let Some(id) = media_id.as_deref() {
        params.push((C::HISTORY_MEDIA_PARAM, id));
    }
    if let Some(id) = episode_id.as_deref() {
        params.push(("episodeId", id));
    }
    params.extend_from_slice(C::HISTORY_EXTRA);
    forward::<C>(arr.request(Method::GET, "/history").query(&params)).await
}

/// Mark a grab as failed: the release is blocklisted and the arr searches
/// for another.
async fn mark_failed<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    path: web::Path<u64>,
) -> Result<HttpResponse> {
    crate::users::require(&req, crate::users::Permission::ArrManage).await?;
    let id = path.into_inner();
    info!("{}: history record {id} marked as failed", C::NAME);
    forward::<C>(arr.request(Method::POST, &format!("/history/failed/{id}"))).await
}

/* Blocklist ─────────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BlocklistQuery {
    page: Option<u32>,
    page_size: Option<u32>,
}

/// Releases the arr won't grab again, newest first.
async fn blocklist<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    query: web::Query<BlocklistQuery>,
) -> Result<HttpResponse> {
    crate::users::require(&req, crate::users::Permission::ActivityView).await?;
    let page = query.page.unwrap_or(1).max(1).to_string();
    let page_size = query.page_size.unwrap_or(25).clamp(1, 200).to_string();
    let mut params: Vec<(&str, &str)> = vec![
        ("page", page.as_str()),
        ("pageSize", page_size.as_str()),
        ("sortKey", "date"),
        ("sortDirection", "descending"),
    ];
    params.extend_from_slice(C::HISTORY_EXTRA);
    forward::<C>(arr.request(Method::GET, "/blocklist").query(&params)).await
}

/// Let the arr grab a blocklisted release again.
async fn unblock<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    path: web::Path<u64>,
) -> Result<HttpResponse> {
    crate::users::require(&req, crate::users::Permission::ArrManage).await?;
    let id = path.into_inner();
    info!("{}: blocklist entry {id} removed", C::NAME);
    forward::<C>(arr.request(Method::DELETE, &format!("/blocklist/{id}"))).await
}

#[derive(Deserialize)]
struct IdsBody {
    ids: Vec<u64>,
}

/// Remove many blocklist entries at once.
async fn unblock_many<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    body: web::Json<IdsBody>,
) -> Result<HttpResponse> {
    crate::users::require(&req, crate::users::Permission::ArrManage).await?;
    if body.ids.is_empty() || body.ids.len() > 1000 {
        return Err(Error::BadRequest("Pick between 1 and 1000 entries".into()));
    }
    info!("{}: {} blocklist entries removed", C::NAME, body.ids.len());
    forward::<C>(arr.request(Method::DELETE, "/blocklist/bulk").json(&json!({ "ids": body.ids }))).await
}

/* Manual import ─────────────────────────────────────────────────────────── */

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ManualImportQuery {
    download_id: Option<String>,
    folder: Option<String>,
    media_id: Option<u64>,
}

fn clean(value: &str, max: usize, what: &str) -> Result<()> {
    if value.is_empty() || value.len() > max || value.chars().any(char::is_control) {
        return Err(Error::BadRequest(format!("Invalid {what}")));
    }
    Ok(())
}

/// The files in a download or folder, with what the arr thinks each one is
/// and why it would reject it. Lists paths on the server, so admin only.
async fn manual_import_candidates<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    query: web::Query<ManualImportQuery>,
) -> Result<HttpResponse> {
    crate::users::require(&req, crate::users::Permission::ArrManage).await?;
    let media_id = query.media_id.map(|id| id.to_string());
    let mut params: Vec<(&str, &str)> = vec![("filterExistingFiles", "true")];
    match (query.download_id.as_deref(), query.folder.as_deref()) {
        (Some(id), _) if !id.is_empty() => {
            clean(id, 128, "download id")?;
            params.push(("downloadId", id));
        }
        (_, Some(folder)) if !folder.trim().is_empty() => {
            clean(folder.trim(), 1024, "folder")?;
            params.push(("folder", folder.trim()));
        }
        _ => {
            return Err(Error::BadRequest(
                "Give a downloadId or a folder".to_string(),
            ));
        }
    }
    if let Some(id) = media_id.as_deref() {
        params.push((C::IMPORT_MEDIA_PARAM, id));
    }
    forward::<C>(arr.request(Method::GET, "/manualimport").query(&params)).await
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ManualImport {
    files: Vec<Value>,
    import_mode: Option<String>,
}

/// Import the chosen files with the arr's ManualImport command.
async fn manual_import<C: Arr>(
    req: HttpRequest,
    arr: web::Data<C>,
    body: web::Json<ManualImport>,
) -> Result<HttpResponse> {
    crate::users::require(&req, crate::users::Permission::ArrManage).await?;
    let ManualImport { files, import_mode } = body.into_inner();
    let mode = import_mode.as_deref().unwrap_or("move");
    if !matches!(mode, "move" | "copy" | "auto") {
        return Err(Error::BadRequest(format!("Unknown import mode {mode:?}")));
    }
    if files.is_empty() || files.len() > 500 {
        return Err(Error::BadRequest(
            "Choose between 1 and 500 files".to_string(),
        ));
    }
    if files
        .iter()
        .any(|f| f["path"].as_str().is_none_or(str::is_empty))
    {
        return Err(Error::BadRequest("Every file needs its path".to_string()));
    }
    info!(
        "{}: manual import of {} file(s) ({mode})",
        C::NAME,
        files.len()
    );
    forward::<C>(arr.request(Method::POST, "/command").json(&json!({
        "name": "ManualImport",
        "files": files,
        "importMode": mode,
    })))
    .await
}

/// Quality definitions, for choosing a file's quality on import.
async fn quality_definitions<C: Arr>(arr: web::Data<C>) -> Result<HttpResponse> {
    forward::<C>(arr.request(Method::GET, "/qualitydefinition")).await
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
    )
    .service(
        web::resource("/history")
            .guard(guard::Get())
            .to(history::<C>),
    )
    .service(
        web::resource("/blocklist")
            .guard(guard::Get())
            .to(blocklist::<C>),
    )
    .service(
        web::resource("/blocklist/bulk")
            .guard(guard::Delete())
            .to(unblock_many::<C>),
    )
    .service(
        web::resource("/blocklist/{id}")
            .guard(guard::Delete())
            .to(unblock::<C>),
    )
    .service(
        web::resource("/history/failed/{id}")
            .guard(guard::Post())
            .to(mark_failed::<C>),
    )
    .service(
        web::resource("/manualimport")
            .route(web::get().to(manual_import_candidates::<C>))
            .route(web::post().to(manual_import::<C>)),
    )
    .service(
        web::resource("/qualitydefinition")
            .guard(guard::Get())
            .to(quality_definitions::<C>),
    )
    .configure(library::configure::<C>)
    .configure(system::configure::<C>)
    .configure(settings::configure::<C>);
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

    #[actix_rt::test]
    async fn reads_pass_the_arrs_failures_on() {
        use actix_web::{App, test};
        use wiremock::{Mock, MockServer, ResponseTemplate};

        let server = MockServer::start().await;
        Mock::given(wiremock::matchers::any())
            .respond_with(
                ResponseTemplate::new(401).set_body_json(json!({"message": "Unauthorized"})),
            )
            .mount(&server)
            .await;
        let mut config = crate::config::models::AppConfig::default();
        config.sonarr.url = server.uri();
        config.radarr.url = server.uri();
        let config = std::sync::Arc::new(std::sync::RwLock::new(config));
        let app = test::init_service(
            App::new()
                .app_data(web::Data::new(SonarrClient::new(config.clone())))
                .app_data(web::Data::new(RadarrClient::new(config)))
                .service(
                    web::scope("/sonarr")
                        .configure(crate::sonarr::series::configure)
                        .configure(crate::sonarr::profiles::configure)
                        .configure(crate::sonarr::calendar::configure),
                )
                .service(
                    web::scope("/radarr")
                        .configure(crate::radarr::movies::configure)
                        .configure(crate::radarr::calendar::configure),
                ),
        )
        .await;
        for uri in [
            "/sonarr/series",
            "/sonarr/lookup?term=a",
            "/sonarr/qualityprofile",
            "/sonarr/calendar",
            "/radarr/movie/1",
            "/radarr/calendar",
        ] {
            let resp = test::call_service(&app, test::TestRequest::get().uri(uri).to_request()).await;
            assert_eq!(resp.status(), 503, "{uri}");
        }
    }

    #[test]
    fn tag_labels_are_normalized() {
        assert_eq!(tag_label(" 4K Remux ").unwrap(), "4k-remux");
        assert!(tag_label("").is_err());
        assert!(tag_label("a/b").is_err());
    }
}
