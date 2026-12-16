//! The Newznab API: capabilities (`t=caps`) and search results (RSS with
//! `newznab:attr` elements), as served by NZBGeek, NZBFinder, DrunkenSlug,
//! nzbhydra2, Prowlarr's proxy and the rest.

use quick_xml::events::{BytesStart, Event};
use quick_xml::reader::Reader;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Category {
    pub id: u32,
    pub name: String,
    #[serde(default)]
    pub subcats: Vec<Category>,
}

/// Which search types an indexer has and which parameters each takes.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Caps {
    /// Most results one request returns.
    pub limit_max: Option<u32>,
    pub limit_default: Option<u32>,
    /// `t=search`, `t=tvsearch`, `t=movie`: supported parameters, or `None`
    /// when the search type isn't available.
    pub search: Option<Vec<String>>,
    pub tv_search: Option<Vec<String>>,
    pub movie_search: Option<Vec<String>>,
    pub categories: Vec<Category>,
    pub server_title: Option<String>,
}

impl Caps {
    pub fn supports(&self, kind: SearchKind, param: &str) -> bool {
        let list = match kind {
            SearchKind::Search => &self.search,
            SearchKind::Tv => &self.tv_search,
            SearchKind::Movie => &self.movie_search,
        };
        list.as_ref()
            .is_some_and(|l| l.iter().any(|p| p.eq_ignore_ascii_case(param)))
    }

    pub fn has(&self, kind: SearchKind) -> bool {
        match kind {
            SearchKind::Search => self.search.is_some(),
            SearchKind::Tv => self.tv_search.is_some(),
            SearchKind::Movie => self.movie_search.is_some(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SearchKind {
    Search,
    Tv,
    Movie,
}

impl SearchKind {
    pub fn t(self) -> &'static str {
        match self {
            Self::Search => "search",
            Self::Tv => "tvsearch",
            Self::Movie => "movie",
        }
    }
}

/// An error an indexer reported (`<error code="100" description="…"/>`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApiError {
    pub code: u32,
    pub description: String,
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let hint = match self.code {
            100..=102 => " (check the API key)",
            429 | 500 if self.description.to_lowercase().contains("limit") => {
                " (API limit reached)"
            }
            _ => "",
        };
        write!(f, "{} (code {}){hint}", self.description, self.code)
    }
}

fn attr(e: &BytesStart, name: &[u8]) -> Option<String> {
    e.attributes()
        .flatten()
        .find(|a| a.key.local_name().as_ref() == name)
        .map(|a| String::from_utf8_lossy(&a.value).into_owned())
        .map(|v| {
            quick_xml::escape::unescape(&v)
                .map(|c| c.into_owned())
                .unwrap_or(v)
        })
}

fn params(e: &BytesStart) -> Option<Vec<String>> {
    if attr(e, b"available").is_some_and(|a| a.eq_ignore_ascii_case("no")) {
        return None;
    }
    Some(
        attr(e, b"supportedParams")
            .unwrap_or_else(|| "q".into())
            .split(',')
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty())
            .collect(),
    )
}

/// Look for an `<error>` reply before parsing anything else.
fn find_error(xml: &[u8]) -> Option<ApiError> {
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                if e.local_name().as_ref() == b"error" {
                    return Some(ApiError {
                        code: attr(&e, b"code").and_then(|c| c.parse().ok()).unwrap_or(0),
                        description: attr(&e, b"description")
                            .unwrap_or_else(|| "unknown error".into()),
                    });
                }
                // Only the root element can be an error.
                return None;
            }
            Ok(Event::Eof) | Err(_) => return None,
            _ => {}
        }
        buf.clear();
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ParseError {
    #[error("{0}")]
    Api(ApiError),
    #[error("not a Newznab response: {0}")]
    Invalid(String),
}

pub fn parse_caps(xml: &[u8]) -> Result<Caps, ParseError> {
    if let Some(e) = find_error(xml) {
        return Err(ParseError::Api(e));
    }
    let mut reader = Reader::from_reader(xml);
    reader.config_mut().trim_text(true);
    let mut buf = Vec::new();
    let mut caps = Caps::default();
    let mut seen_root = false;
    let mut in_searching = false;
    let mut current_cat: Option<Category> = None;
    loop {
        let ev = reader
            .read_event_into(&mut buf)
            .map_err(|e| ParseError::Invalid(e.to_string()))?;
        match ev {
            Event::Start(ref e) | Event::Empty(ref e) => {
                let empty = matches!(ev, Event::Empty(_));
                match e.local_name().as_ref() {
                    b"caps" => seen_root = true,
                    b"server" => caps.server_title = attr(e, b"title"),
                    b"limits" => {
                        caps.limit_max = attr(e, b"max").and_then(|v| v.parse().ok());
                        caps.limit_default = attr(e, b"default").and_then(|v| v.parse().ok());
                    }
                    b"searching" => in_searching = !empty,
                    b"search" if in_searching => caps.search = params(e),
                    b"tv-search" if in_searching => caps.tv_search = params(e),
                    b"movie-search" if in_searching => caps.movie_search = params(e),
                    b"category" => {
                        let cat = Category {
                            id: attr(e, b"id").and_then(|v| v.parse().ok()).unwrap_or(0),
                            name: attr(e, b"name").unwrap_or_default(),
                            subcats: Vec::new(),
                        };
                        if empty {
                            caps.categories.push(cat);
                        } else {
                            current_cat = Some(cat);
                        }
                    }
                    b"subcat" => {
                        if let Some(c) = current_cat.as_mut() {
                            c.subcats.push(Category {
                                id: attr(e, b"id").and_then(|v| v.parse().ok()).unwrap_or(0),
                                name: attr(e, b"name").unwrap_or_default(),
                                subcats: Vec::new(),
                            });
                        }
                    }
                    _ => {}
                }
            }
            Event::End(e) => match e.local_name().as_ref() {
                b"searching" => in_searching = false,
                b"category" => {
                    if let Some(c) = current_cat.take() {
                        caps.categories.push(c);
                    }
                }
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
        buf.clear();
    }
    if !seen_root {
        return Err(ParseError::Invalid("no <caps> element".into()));
    }
    Ok(caps)
}

/// One search result.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Release {
    pub title: String,
    pub guid: String,
    /// Where the NZB downloads from (carries the indexer's API key, so it
    /// never goes to the browser).
    #[serde(skip)]
    pub link: String,
    /// The indexer's page for the release.
    pub info_url: Option<String>,
    pub size: u64,
    /// Unix time it was posted.
    pub published: Option<i64>,
    pub categories: Vec<u32>,
    pub grabs: Option<u32>,
    pub files: Option<u32>,
    pub poster: Option<String>,
    pub group: Option<String>,
    pub imdb_id: Option<String>,
    pub tvdb_id: Option<u32>,
    pub tmdb_id: Option<u32>,
    pub season: Option<String>,
    pub episode: Option<String>,
    /// The indexer marks it as passworded.
    pub password: bool,
}

fn parse_date(s: &str) -> Option<i64> {
    let s = s.trim();
    chrono::DateTime::parse_from_rfc2822(s)
        .or_else(|_| chrono::DateTime::parse_from_rfc3339(s))
        .map(|d| d.timestamp())
        .ok()
}

/// Parse a search response. Results without a download link are dropped.
pub fn parse_results(xml: &[u8]) -> Result<Vec<Release>, ParseError> {
    if let Some(e) = find_error(xml) {
        return Err(ParseError::Api(e));
    }
    let mut reader = Reader::from_reader(xml);
    let mut buf = Vec::new();
    let mut out = Vec::new();
    let mut item: Option<Release> = None;
    let mut field: Option<Vec<u8>> = None;
    let mut text = String::new();
    let mut seen_channel = false;
    loop {
        let ev = reader
            .read_event_into(&mut buf)
            .map_err(|e| ParseError::Invalid(e.to_string()))?;
        match ev {
            Event::Start(ref e) | Event::Empty(ref e) => {
                let name = e.local_name().as_ref().to_vec();
                match name.as_slice() {
                    b"channel" | b"rss" => seen_channel = true,
                    b"item" => item = Some(Release::default()),
                    b"enclosure" => {
                        if let Some(r) = item.as_mut() {
                            if let Some(url) = attr(e, b"url") {
                                r.link = url;
                            }
                            if r.size == 0 {
                                r.size =
                                    attr(e, b"length").and_then(|v| v.parse().ok()).unwrap_or(0);
                            }
                        }
                    }
                    b"attr" => {
                        if let (Some(r), Some(n), Some(v)) =
                            (item.as_mut(), attr(e, b"name"), attr(e, b"value"))
                        {
                            match n.to_ascii_lowercase().as_str() {
                                "size" => r.size = v.parse().unwrap_or(r.size),
                                "category" => {
                                    if let Ok(c) = v.parse()
                                        && !r.categories.contains(&c)
                                    {
                                        r.categories.push(c);
                                    }
                                }
                                "grabs" => r.grabs = v.parse().ok(),
                                "files" => r.files = v.parse().ok(),
                                "poster" => r.poster = Some(v),
                                "group" => r.group = Some(v),
                                "imdb" | "imdbid" => {
                                    let digits = v.trim_start_matches("tt");
                                    if !digits.is_empty() && digits != "0" {
                                        r.imdb_id = Some(format!("tt{digits:0>7}"));
                                    }
                                }
                                "tvdbid" => r.tvdb_id = v.parse().ok().filter(|x| *x > 0),
                                "tmdbid" => r.tmdb_id = v.parse().ok().filter(|x| *x > 0),
                                "season" => r.season = Some(v),
                                "episode" => r.episode = Some(v),
                                "password" => {
                                    r.password = v == "1" || v.eq_ignore_ascii_case("true")
                                }
                                "usenetdate" => {
                                    if let Some(d) = parse_date(&v) {
                                        r.published = Some(d);
                                    }
                                }
                                _ => {}
                            }
                        }
                    }
                    _ if item.is_some() && matches!(ev, Event::Start(_)) => {
                        field = Some(name);
                        text.clear();
                    }
                    _ => {}
                }
            }
            Event::Text(t) => {
                if field.is_some() {
                    text.push_str(&t.decode().map_err(|e| ParseError::Invalid(e.to_string()))?);
                }
            }
            Event::GeneralRef(r) => {
                if field.is_some() {
                    let name = String::from_utf8_lossy(&r).into_owned();
                    if let Ok(s) = quick_xml::escape::unescape(&format!("&{name};")) {
                        text.push_str(&s);
                    }
                }
            }
            Event::CData(t) => {
                if field.is_some() {
                    text.push_str(&String::from_utf8_lossy(&t));
                }
            }
            Event::End(e) => {
                let name = e.local_name().as_ref().to_vec();
                if name == b"item" {
                    if let Some(r) = item.take()
                        && !r.link.is_empty()
                        && !r.title.is_empty()
                    {
                        out.push(r);
                    }
                } else if field.as_deref() == Some(name.as_slice()) {
                    if let Some(r) = item.as_mut() {
                        let v = text.trim().to_string();
                        match name.as_slice() {
                            b"title" => r.title = v,
                            b"guid" => r.guid = v,
                            b"link" if r.link.is_empty() => r.link = v,
                            b"comments" => {
                                r.info_url = Some(v.trim_end_matches("#comments").to_string())
                            }
                            b"pubDate" => {
                                if r.published.is_none() {
                                    r.published = parse_date(&v);
                                }
                            }
                            b"category" => {
                                if let Ok(c) = v.parse()
                                    && !r.categories.contains(&c)
                                {
                                    r.categories.push(c);
                                }
                            }
                            _ => {}
                        }
                    }
                    field = None;
                }
            }
            Event::Eof => break,
            _ => {}
        }
        buf.clear();
    }
    if !seen_channel {
        return Err(ParseError::Invalid("no <rss> or <channel> element".into()));
    }
    for r in out.iter_mut() {
        if r.guid.is_empty() {
            r.guid = r.link.clone();
        }
        if r.info_url.as_ref().is_some_and(|u| !u.starts_with("http")) {
            r.info_url = None;
        }
    }
    Ok(out)
}

/// What to search for.
#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct Query {
    #[serde(default)]
    pub q: Option<String>,
    #[serde(default)]
    pub kind: Option<SearchKind>,
    #[serde(default)]
    pub imdbid: Option<String>,
    #[serde(default)]
    pub tvdbid: Option<u32>,
    #[serde(default)]
    pub tmdbid: Option<u32>,
    #[serde(default)]
    pub season: Option<u32>,
    #[serde(default)]
    pub ep: Option<u32>,
    /// "MM/DD" of a daily show's episode; the season is then the year.
    #[serde(default)]
    pub date: Option<String>,
    #[serde(default)]
    pub categories: Vec<u32>,
    /// Asks for the newest releases when there is nothing to search for.
    #[serde(skip)]
    pub latest: bool,
}

impl Query {
    pub fn has_id(&self) -> bool {
        self.imdbid.is_some() || self.tvdbid.is_some() || self.tmdbid.is_some()
    }
}

/// The query parameters for one indexer, using only what its caps say it
/// supports. `None` when it can't run this search at all (for example an ID
/// search with no text to fall back on).
pub fn build_params(
    query: &Query,
    caps: &Caps,
    default_categories: &[u32],
    limit: u32,
) -> Option<Vec<(String, String)>> {
    let wants_tv =
        query.tvdbid.is_some() || query.season.is_some() || query.kind == Some(SearchKind::Tv);
    let wants_movie =
        query.imdbid.is_some() || query.tmdbid.is_some() || query.kind == Some(SearchKind::Movie);
    let kind = if wants_tv && caps.has(SearchKind::Tv) {
        SearchKind::Tv
    } else if wants_movie && caps.has(SearchKind::Movie) {
        SearchKind::Movie
    } else {
        SearchKind::Search
    };
    let mut p: Vec<(String, String)> = vec![("t".into(), kind.t().into())];
    let mut has_id = false;
    let imdb = query
        .imdbid
        .as_ref()
        .map(|i| i.trim_start_matches("tt").to_string())
        .filter(|i| !i.is_empty());
    if let Some(i) = imdb.filter(|_| caps.supports(kind, "imdbid")) {
        p.push(("imdbid".into(), i));
        has_id = true;
    }
    if let Some(i) = query.tmdbid.filter(|_| caps.supports(kind, "tmdbid")) {
        p.push(("tmdbid".into(), i.to_string()));
        has_id = true;
    }
    if let Some(i) = query.tvdbid.filter(|_| caps.supports(kind, "tvdbid")) {
        p.push(("tvdbid".into(), i.to_string()));
        has_id = true;
    }
    if kind == SearchKind::Tv {
        if let Some(s) = query.season.filter(|_| caps.supports(kind, "season")) {
            p.push(("season".into(), s.to_string()));
        }
        let ep = query.date.clone().or(query.ep.map(|e| e.to_string()));
        if let Some(e) = ep.filter(|_| caps.supports(kind, "ep")) {
            p.push(("ep".into(), e));
        }
    }
    let text = query
        .q
        .as_ref()
        .map(|q| q.trim().to_string())
        .filter(|q| !q.is_empty());
    match text {
        // Text narrows ID searches wrongly on some indexers; send it only
        // without an ID.
        Some(q) if !has_id => {
            if kind != SearchKind::Search && !caps.supports(kind, "q") {
                p[0].1 = SearchKind::Search.t().into();
                p.retain(|(k, _)| k == "t");
            }
            let mut q = q;
            // Without season support, put SxxEyy in the text.
            if kind == SearchKind::Tv
                && !caps.supports(kind, "season")
                && let Some(s) = query.season
            {
                q = match (&query.date, query.ep) {
                    (Some(d), _) => format!("{q} {s} {}", d.replace('/', " ")),
                    (None, Some(e)) => format!("{q} S{s:02}E{e:02}"),
                    (None, None) => format!("{q} S{s:02}"),
                };
            }
            p.push(("q".into(), q));
        }
        // Without the ids it would answer with whatever is newest.
        None if !has_id
            && !query.latest
            && (kind == SearchKind::Search || query.has_id()) =>
        {
            return None;
        }
        _ => {}
    }
    let cats: Vec<u32> = if query.categories.is_empty() {
        default_categories.to_vec()
    } else {
        query.categories.clone()
    };
    if !cats.is_empty() {
        p.push((
            "cat".into(),
            cats.iter()
                .map(u32::to_string)
                .collect::<Vec<_>>()
                .join(","),
        ));
    }
    let limit = caps.limit_max.map_or(limit, |m| limit.min(m));
    p.push(("limit".into(), limit.to_string()));
    p.push(("extended".into(), "1".into()));
    Some(p)
}

#[cfg(test)]
mod tests {
    use super::*;

    const CAPS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<caps>
  <server version="1.0" title="Example Indexer" />
  <limits max="100" default="50"/>
  <searching>
    <search available="yes" supportedParams="q"/>
    <tv-search available="yes" supportedParams="q,tvdbid,season,ep"/>
    <movie-search available="yes" supportedParams="q,imdbid"/>
    <audio-search available="no" supportedParams=""/>
  </searching>
  <categories>
    <category id="2000" name="Movies">
      <subcat id="2040" name="HD"/>
    </category>
    <category id="5000" name="TV"/>
  </categories>
</caps>"#;

    const RESULTS: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:newznab="http://www.newznab.com/DTD/2010/feeds/attributes/">
<channel>
  <title>example</title>
  <item>
    <title>Show.S01E02.1080p.WEB.h264-GROUP</title>
    <guid isPermaLink="true">https://idx.example/details/abc</guid>
    <link>https://idx.example/getnzb/abc.nzb&amp;i=1&amp;r=SECRET</link>
    <comments>https://idx.example/details/abc#comments</comments>
    <pubDate>Mon, 14 Dec 2026 10:00:00 +0000</pubDate>
    <category>TV &gt; HD</category>
    <enclosure url="https://idx.example/getnzb/abc.nzb&amp;i=1&amp;r=SECRET" length="1500000000" type="application/x-nzb"/>
    <newznab:attr name="category" value="5000"/>
    <newznab:attr name="category" value="5040"/>
    <newznab:attr name="size" value="1500000000"/>
    <newznab:attr name="grabs" value="42"/>
    <newznab:attr name="tvdbid" value="12345"/>
    <newznab:attr name="imdb" value="0944947"/>
    <newznab:attr name="season" value="S01"/>
    <newznab:attr name="episode" value="E02"/>
  </item>
  <item><title>No link</title></item>
</channel>
</rss>"#;

    #[test]
    fn parses_caps() {
        let caps = parse_caps(CAPS.as_bytes()).unwrap();
        assert_eq!(caps.server_title.as_deref(), Some("Example Indexer"));
        assert_eq!(caps.limit_max, Some(100));
        assert!(caps.supports(SearchKind::Tv, "tvdbid"));
        assert!(!caps.supports(SearchKind::Movie, "tmdbid"));
        assert_eq!(caps.categories.len(), 2);
        assert_eq!(caps.categories[0].subcats[0].id, 2040);
    }

    #[test]
    fn parses_results_and_hides_links() {
        let r = parse_results(RESULTS.as_bytes()).unwrap();
        assert_eq!(r.len(), 1);
        let x = &r[0];
        assert_eq!(x.title, "Show.S01E02.1080p.WEB.h264-GROUP");
        assert_eq!(x.link, "https://idx.example/getnzb/abc.nzb&i=1&r=SECRET");
        assert_eq!(
            x.info_url.as_deref(),
            Some("https://idx.example/details/abc")
        );
        assert_eq!(x.size, 1_500_000_000);
        assert_eq!(x.categories, vec![5000, 5040]);
        assert_eq!(x.grabs, Some(42));
        assert_eq!(x.tvdb_id, Some(12345));
        assert_eq!(x.imdb_id.as_deref(), Some("tt0944947"));
        assert_eq!(x.published, Some(1797242400));
        let json = serde_json::to_string(x).unwrap();
        assert!(
            !json.contains("SECRET"),
            "the download link never reaches the browser"
        );
    }

    #[test]
    fn reports_indexer_errors() {
        let err = parse_results(
            br#"<?xml version="1.0"?><error code="100" description="Incorrect user credentials"/>"#,
        )
        .unwrap_err();
        assert!(err.to_string().contains("check the API key"), "{err}");
        assert!(parse_caps(b"<html>nope</html>").is_err());
    }

    #[test]
    fn builds_params_from_caps() {
        let caps = parse_caps(CAPS.as_bytes()).unwrap();
        let get = |p: &[(String, String)], k: &str| {
            p.iter().find(|(a, _)| a == k).map(|(_, v)| v.clone())
        };

        let tv = Query {
            q: Some("Show".into()),
            tvdbid: Some(12345),
            season: Some(1),
            ep: Some(2),
            ..Default::default()
        };
        let p = build_params(&tv, &caps, &[5000], 500).unwrap();
        assert_eq!(get(&p, "t").as_deref(), Some("tvsearch"));
        assert_eq!(get(&p, "tvdbid").as_deref(), Some("12345"));
        assert_eq!(get(&p, "q"), None, "no text with an id");
        assert_eq!(
            get(&p, "limit").as_deref(),
            Some("100"),
            "capped at the indexer's max"
        );
        assert_eq!(get(&p, "cat").as_deref(), Some("5000"));

        // tmdbid isn't supported for movies here: falls back to text.
        let movie = Query {
            q: Some("Film 2020".into()),
            tmdbid: Some(9),
            kind: Some(SearchKind::Movie),
            ..Default::default()
        };
        let p = build_params(&movie, &caps, &[], 50).unwrap();
        assert_eq!(get(&p, "t").as_deref(), Some("movie"));
        assert_eq!(get(&p, "q").as_deref(), Some("Film 2020"));
        assert_eq!(get(&p, "tmdbid"), None);

        let nothing = Query {
            tmdbid: Some(9),
            ..Default::default()
        };
        assert!(
            build_params(
                &nothing,
                &Caps {
                    search: Some(vec!["q".into()]),
                    ..Default::default()
                },
                &[],
                50
            )
            .is_none()
        );
    }
}
