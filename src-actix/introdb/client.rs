//! Client for TheIntroDB (https://theintrodb.org), a community database of
//! intro, recap and credits timestamps. Used to fill in what Plex markers and
//! chapters don't cover.

use dashmap::DashMap;
use log::warn;
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

const API_BASE: &str = "https://api.theintrodb.org/v4";
const HIT_TTL: Duration = Duration::from_secs(12 * 60 * 60);
const MISS_TTL: Duration = Duration::from_secs(60 * 60);
/// How far apart a shared timestamp may be for two release versions to count as aligned.
const ALIGN_TOLERANCE_MS: u64 = 5_000;
/// Other release versions consulted when the closest one is missing a segment type.
const MAX_EXTRA_VERSIONS: usize = 2;

/// One skippable region, in milliseconds from the start of the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Segment {
    pub start_ms: u64,
    pub end_ms: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct SkipData {
    pub intro: Vec<Segment>,
    pub recap: Vec<Segment>,
    pub credits: Vec<Segment>,
}

impl SkipData {
    fn is_empty(&self) -> bool {
        self.intro.is_empty() && self.recap.is_empty() && self.credits.is_empty()
    }

    fn is_complete(&self) -> bool {
        !self.intro.is_empty() && !self.recap.is_empty() && !self.credits.is_empty()
    }
}

/// Signed offset (ms) that maps `other`'s timeline onto `primary`'s, found
/// from a timestamp both versions have (intro start, else credits start).
/// `None` when they share nothing or don't line up within tolerance.
fn alignment_offset(primary: &SkipData, other: &SkipData) -> Option<i64> {
    let anchors = [
        (primary.intro.first(), other.intro.first()),
        (primary.credits.first(), other.credits.first()),
    ];
    anchors.into_iter().find_map(|pair| match pair {
        (Some(p), Some(o)) => {
            let offset = p.start_ms as i64 - o.start_ms as i64;
            (offset.unsigned_abs() <= ALIGN_TOLERANCE_MS).then_some(offset)
        }
        _ => None,
    })
}

/// Fill segment types `primary` lacks from another release version of the
/// same episode, but only when the two versions line up. Community
/// submissions are often spread across versions that differ by a few seconds,
/// so one version may have the recap while the closest match doesn't.
fn fill_from_version(primary: &mut SkipData, other: &SkipData, duration_ms: u64) {
    let Some(offset) = alignment_offset(primary, other) else { return };
    let shift = |segs: &[Segment]| -> Vec<Segment> {
        segs.iter()
            .filter_map(|s| {
                let start = (s.start_ms as i64 + offset).max(0) as u64;
                let mut end = (s.end_ms as i64 + offset).max(0) as u64;
                if duration_ms > 0 {
                    end = end.min(duration_ms);
                }
                (end > start).then_some(Segment { start_ms: start, end_ms: end })
            })
            .collect()
    };
    if primary.intro.is_empty() {
        primary.intro = shift(&other.intro);
    }
    if primary.recap.is_empty() {
        primary.recap = shift(&other.recap);
    }
    if primary.credits.is_empty() {
        primary.credits = shift(&other.credits);
    }
}

/// A show's external id, in the priority order TheIntroDB prefers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShowId {
    Tvdb(String),
    Tmdb(String),
    Imdb(String),
}

impl ShowId {
    fn query(&self) -> (&'static str, &str) {
        match self {
            ShowId::Tvdb(id) => ("tvdb_id", id),
            ShowId::Tmdb(id) => ("tmdb_id", id),
            ShowId::Imdb(id) => ("imdb_id", id),
        }
    }
}

/// Pick the best id from a Plex `Guid` array (`[{"id": "tvdb://123"}, ...]`).
pub fn show_id_from_guids(guids: &serde_json::Value) -> Option<ShowId> {
    let ids: Vec<&str> = guids
        .as_array()?
        .iter()
        .filter_map(|g| g["id"].as_str())
        .collect();
    let find = |prefix: &str| {
        ids.iter()
            .find_map(|id| id.strip_prefix(prefix))
            .filter(|v| !v.is_empty())
            .map(str::to_string)
    };
    let numeric = |v: &String| v.chars().all(|c| c.is_ascii_digit());
    if let Some(v) = find("tvdb://").filter(numeric) {
        return Some(ShowId::Tvdb(v));
    }
    if let Some(v) = find("tmdb://").filter(numeric) {
        return Some(ShowId::Tmdb(v));
    }
    find("imdb://").filter(|v| v.starts_with("tt")).map(ShowId::Imdb)
}

#[derive(Deserialize)]
struct RawSegment {
    start_ms: Option<u64>,
    end_ms: Option<u64>,
}

#[derive(Deserialize)]
struct RawVersion {
    duration_ms: u64,
}

#[derive(Deserialize)]
struct RawVersions {
    #[serde(default)]
    versions: Vec<RawVersion>,
}

#[derive(Deserialize, Default)]
struct RawMedia {
    #[serde(default)]
    intro: Vec<RawSegment>,
    #[serde(default)]
    recap: Vec<RawSegment>,
    #[serde(default)]
    credits: Vec<RawSegment>,
}

/// Apply TheIntroDB's null/zero rules: `start_ms: null` is the start of the
/// file, `end_ms: 0` is "no segment", and `end_ms: null` (credits only) runs
/// to the end of the file.
fn normalise(raw: RawMedia, duration_ms: u64) -> SkipData {
    let convert = |segs: Vec<RawSegment>, open_end_to_duration: bool| -> Vec<Segment> {
        segs.into_iter()
            .filter_map(|s| {
                let start_ms = s.start_ms.unwrap_or(0);
                let end_ms = match s.end_ms {
                    Some(0) => return None,
                    Some(end) => end,
                    None if open_end_to_duration && duration_ms > 0 => duration_ms,
                    None => return None,
                };
                (end_ms > start_ms).then_some(Segment { start_ms, end_ms })
            })
            .collect()
    };
    SkipData {
        intro: convert(raw.intro, false),
        recap: convert(raw.recap, false),
        credits: convert(raw.credits, true),
    }
}

pub struct IntroDbClient {
    http: reqwest::Client,
    cache: DashMap<String, (Instant, SkipData)>,
}

impl IntroDbClient {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(10))
            .user_agent(concat!("Playarr/", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("Failed to create HTTP client");
        Self { http, cache: DashMap::new() }
    }

    /// Cached result for a Plex rating key, if still fresh.
    pub fn cached(&self, rating_key: &str) -> Option<SkipData> {
        let entry = self.cache.get(rating_key)?;
        let (stored_at, data) = entry.value();
        let ttl = if data.is_empty() { MISS_TTL } else { HIT_TTL };
        (stored_at.elapsed() < ttl).then(|| data.clone())
    }

    pub fn store(&self, rating_key: &str, data: SkipData) {
        self.cache.insert(rating_key.to_string(), (Instant::now(), data));
    }

    /// Look up an episode. Segment types missing from the release version
    /// closest to `duration_ms` are filled from other versions that line up.
    ///
    /// Failures are logged and treated as "no data" so a missing lookup never
    /// breaks playback. The returned flag is false when any request failed
    /// (rate limit, server error, network), meaning the result is incomplete
    /// and must not be cached.
    pub async fn episode(&self, show: &ShowId, season: u64, episode: u64, duration_ms: u64) -> (SkipData, bool) {
        let coords = EpisodeQuery { show, season, episode };
        let raw = match self.get::<RawMedia>(&coords, &[("duration_ms", duration_ms)]).await {
            Ok(Some(raw)) => raw,
            Ok(None) => return (SkipData::default(), true),
            Err(()) => return (SkipData::default(), false),
        };
        let mut data = normalise(raw, duration_ms);
        if data.is_empty() || data.is_complete() || duration_ms == 0 {
            return (data, true);
        }

        let listing = match self.get::<RawVersions>(&coords, &[("list_versions", 1)]).await {
            Ok(Some(listing)) => listing,
            Ok(None) => return (data, true),
            Err(()) => return (data, false),
        };
        // The API already returned the closest version if one is within 5
        // minutes, so skip that one and try the next closest few.
        let mut versions: Vec<u64> = listing.versions.iter().map(|v| v.duration_ms).filter(|d| *d > 0).collect();
        versions.sort_by_key(|d| d.abs_diff(duration_ms));
        let already_have = versions.first().is_some_and(|d| d.abs_diff(duration_ms) <= 5 * 60 * 1000);
        for version_ms in versions.into_iter().skip(usize::from(already_have)).take(MAX_EXTRA_VERSIONS) {
            match self.get::<RawMedia>(&coords, &[("duration_ms", version_ms)]).await {
                Ok(Some(raw)) => fill_from_version(&mut data, &normalise(raw, version_ms), duration_ms),
                Ok(None) => {}
                Err(()) => return (data, false),
            }
            if data.is_complete() {
                break;
            }
        }
        (data, true)
    }

    /// GET /media for an episode. `Ok(None)` when TheIntroDB has nothing
    /// (404); `Err` for failures worth retrying later (429, 5xx, network,
    /// unparseable body).
    async fn get<T: serde::de::DeserializeOwned>(&self, q: &EpisodeQuery<'_>, extra: &[(&str, u64)]) -> Result<Option<T>, ()> {
        let (id_name, id_value) = q.show.query();
        let mut query: Vec<(&str, String)> = vec![
            (id_name, id_value.to_string()),
            ("season", q.season.to_string()),
            ("episode", q.episode.to_string()),
        ];
        for (name, value) in extra {
            match *name {
                "list_versions" => query.push((name, "true".to_string())),
                _ if *value > 0 => query.push((name, value.to_string())),
                _ => {}
            }
        }

        let resp = match self.http
            .get(format!("{API_BASE}/media"))
            .query(&query)
            .header("Accept", "application/json")
            .send()
            .await
        {
            Ok(resp) => resp,
            Err(e) => {
                warn!("TheIntroDB request failed: {}", e.without_url());
                return Err(());
            }
        };

        let status = resp.status();
        if status == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !status.is_success() {
            warn!("TheIntroDB returned {} for {} S{}E{}", status.as_u16(), id_name, q.season, q.episode);
            return Err(());
        }
        resp.json::<T>()
            .await
            .map(Some)
            .map_err(|e| warn!("TheIntroDB response could not be parsed: {}", e.without_url()))
    }
}

struct EpisodeQuery<'a> {
    show: &'a ShowId,
    season: u64,
    episode: u64,
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn picks_tvdb_then_tmdb_then_imdb() {
        let all = json!([{"id": "imdb://tt9253284"}, {"id": "tmdb://83867"}, {"id": "tvdb://393189"}]);
        assert_eq!(show_id_from_guids(&all), Some(ShowId::Tvdb("393189".into())));

        let no_tvdb = json!([{"id": "imdb://tt9253284"}, {"id": "tmdb://83867"}]);
        assert_eq!(show_id_from_guids(&no_tvdb), Some(ShowId::Tmdb("83867".into())));

        let imdb_only = json!([{"id": "imdb://tt9253284"}]);
        assert_eq!(show_id_from_guids(&imdb_only), Some(ShowId::Imdb("tt9253284".into())));

        assert_eq!(show_id_from_guids(&json!([{"id": "plex://show/abc"}])), None);
        assert_eq!(show_id_from_guids(&json!(null)), None);
        assert_eq!(show_id_from_guids(&json!([{"id": "tvdb://"}, {"id": "tmdb://x1"}])), None);
    }

    #[test]
    fn normalises_null_and_zero_timestamps() {
        let raw: RawMedia = serde_json::from_value(json!({
            "tvdb_id": 1, "type": "tv",
            "intro": [{"start_ms": 30000, "end_ms": 90000}, {"start_ms": 100, "end_ms": 0}],
            "recap": [{"start_ms": null, "end_ms": 87000}],
            "credits": [{"start_ms": 2338000, "end_ms": null}],
            "preview": [{"start_ms": 1, "end_ms": 2}]
        })).unwrap();
        let data = normalise(raw, 2_593_000);
        assert_eq!(data.intro, vec![Segment { start_ms: 30000, end_ms: 90000 }]);
        assert_eq!(data.recap, vec![Segment { start_ms: 0, end_ms: 87000 }]);
        assert_eq!(data.credits, vec![Segment { start_ms: 2_338_000, end_ms: 2_593_000 }]);
    }

    fn seg(start_ms: u64, end_ms: u64) -> Segment {
        Segment { start_ms, end_ms }
    }

    #[test]
    fn borrows_missing_segments_from_an_aligned_version() {
        // Andor S1E10: the closest version has no recap; a longer cut does,
        // and its intro starts 368 ms earlier.
        let mut primary = SkipData {
            intro: vec![seg(100_451, 125_047)],
            recap: vec![],
            credits: vec![seg(2_335_653, 2_567_733)],
        };
        let other = SkipData {
            intro: vec![seg(100_083, 124_250)],
            recap: vec![seg(3_000, 100_042)],
            credits: vec![seg(2_334_618, 2_567_700)],
        };
        fill_from_version(&mut primary, &other, 2_567_733);
        assert_eq!(primary.recap, vec![seg(3_368, 100_410)]);
        // Types the primary already has are left alone
        assert_eq!(primary.intro, vec![seg(100_451, 125_047)]);
    }

    #[test]
    fn ignores_versions_that_do_not_line_up() {
        let mut primary = SkipData { intro: vec![seg(100_000, 125_000)], ..Default::default() };
        let other = SkipData {
            intro: vec![seg(160_000, 185_000)],
            recap: vec![seg(0, 160_000)],
            ..Default::default()
        };
        fill_from_version(&mut primary, &other, 2_500_000);
        assert!(primary.recap.is_empty());

        // No shared anchor at all: nothing borrowed
        let mut bare = SkipData { recap: vec![seg(0, 60_000)], ..Default::default() };
        fill_from_version(&mut bare, &other, 2_500_000);
        assert!(bare.intro.is_empty());
    }

    #[test]
    fn aligns_on_credits_when_intro_is_missing() {
        let mut primary = SkipData { credits: vec![seg(2_000_000, 2_200_000)], ..Default::default() };
        let other = SkipData {
            intro: vec![seg(60_000, 90_000)],
            credits: vec![seg(2_002_000, 2_210_000)],
            ..Default::default()
        };
        fill_from_version(&mut primary, &other, 2_200_000);
        assert_eq!(primary.intro, vec![seg(58_000, 88_000)]);
    }

    #[test]
    fn missing_keys_mean_no_segments() {
        let raw: RawMedia = serde_json::from_value(json!({"tvdb_id": 1, "type": "tv", "episodes": []})).unwrap();
        assert_eq!(normalise(raw, 1000), SkipData::default());
    }
}
