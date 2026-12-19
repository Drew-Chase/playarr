pub mod browse;
pub mod client;
pub mod collections;
pub mod hub;
pub mod libraries;
pub mod library_admin;
pub mod media;
pub mod metadata;
pub mod maintenance;
pub mod matching;
pub mod online_extras;
pub mod optimize;
pub mod playlists;
pub mod search;
pub mod sessions;
pub mod shares;
pub mod smart;
pub mod statistics;
pub mod stream;
pub mod subtitles;
pub mod tracks;
pub mod server_settings;
pub mod history;
pub mod server_maintenance;
pub mod timeline;
pub mod users;
pub mod versions;

/// Validate a Plex id (rating key, playlist item id, section id) taken from a
/// request before it is put into a Plex URL path. Plex ids are decimal numbers.
pub(crate) fn plex_id(id: &str) -> crate::http_error::Result<&str> {
    if !id.is_empty() && id.len() <= 20 && id.bytes().all(|b| b.is_ascii_digit()) {
        Ok(id)
    } else {
        Err(crate::http_error::Error::BadRequest(format!(
            "Invalid Plex id: {id:?}"
        )))
    }
}

/// Validate a list of rating keys and require at least one.
pub(crate) fn plex_ids(ids: &[String]) -> crate::http_error::Result<Vec<String>> {
    if ids.is_empty() {
        return Err(crate::http_error::Error::BadRequest(
            "No items given".to_string(),
        ));
    }
    ids.iter()
        .map(|id| plex_id(id).map(str::to_string))
        .collect()
}
