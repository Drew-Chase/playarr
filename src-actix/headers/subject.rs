//! Reading Usenet subject lines: which file and part of a post an article
//! is, what to call the release, and what kind of release it is.
//!
//! Binary posts follow loose conventions rather than a standard, for example
//!
//! ```text
//! [01/20] - "Show.Name.S01E02.1080p.WEB.mkv" yEnc (1/50)
//! Show.Name.S01E02.1080p [03/20] - "abc.part02.rar" yEnc (12/100)
//! ```
//!
//! The part counter at the end is required; posts without one are not
//! binaries. The file counter and the quoted file name are used when there.

use std::sync::LazyLock;

use regex::Regex;
use sha2::{Digest, Sha256};

static PART: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\((\d{1,6})\s*/\s*(\d{1,6})\)\s*$").unwrap());
static YENC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\s*\byenc\b\s*$").unwrap());
static QUOTED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#""([^"]+)""#).unwrap());
static FILE_COUNTER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)[\[(]\s*(\d{1,5})\s*(?:/|of)\s*(\d{1,5})\s*[\])]").unwrap());
static BARE_FILE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)\b([\w.\-]+\.(?:rar|r\d{2}|\d{3}|par2|nfo|sfv|nzb|mkv|mp4|avi|m4v|ts|zip|7z))\b",
    )
    .unwrap()
});
/// What file names end in, longest first, to find the name of the release.
static EXTENSIONS: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)(\.vol\d+[+\-]\d+\.par2|\.par2|\.part\d+\.rar|\.rar|\.r\d{2}|\.\d{3}|\.nfo|\.sfv|\.nzb|\.mkv|\.mp4|\.avi|\.m4v|\.ts|\.zip|\.7z|\.srt|\.jpg|\.png)$",
    )
    .unwrap()
});
static EPISODE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\bS(\d{1,2})[ ._\-]?E(\d{1,3})\b|\b(\d{1,2})x(\d{2,3})\b").unwrap()
});
static SEASON_PACK: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\bS(\d{1,2})\b|\bseason[ ._\-]?(\d{1,2})\b").unwrap());
static DAILY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\b(19|20)\d{2}[.\- ](0[1-9]|1[0-2])[.\- ](0[1-9]|[12]\d|3[01])\b").unwrap()
});
static YEAR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(19[2-9]\d|20[0-4]\d)\b").unwrap());
static VIDEO: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?i)\b(480p|576p|720p|1080[pi]|2160p|4k|uhd|blu-?ray|bdrip|brrip|web-?dl|webrip|web|hdtv|dvdrip|dvdr|remux|x26[45]|h\.?26[45]|hevc|xvid|avc)\b",
    )
    .unwrap()
});
static UHD: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\b(2160p|4k|uhd)\b").unwrap());
static HD: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\b(720p|1080[pi]|blu-?ray|bdrip|brrip|remux)\b").unwrap());
static HEX_NAME: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[0-9a-fA-F]{16,}$").unwrap());

/// One article's place in a post.
#[derive(Debug, Clone, PartialEq)]
pub struct Article {
    /// The subject without its part counter: the same for every part of a file.
    pub file_subject: String,
    /// What the parts of every file of the post share.
    pub post_key: String,
    /// The file's name, when the subject says.
    pub file_name: String,
    /// Which file of the post, from 1; 0 when the subject doesn't say.
    pub file_number: u32,
    /// How many files the post has; 0 when unknown.
    pub total_files: u32,
    pub part: u32,
    pub total_parts: u32,
}

/// Read a subject; `None` when it isn't part of a binary post.
pub fn parse(subject: &str) -> Option<Article> {
    let subject = subject.trim();
    let counter = PART.captures(subject)?;
    let part: u32 = counter[1].parse().ok()?;
    let total_parts: u32 = counter[2].parse().ok()?;
    if part == 0 || total_parts == 0 || part > total_parts {
        return None;
    }
    let file_subject = subject[..counter.get(0)?.start()].trim_end().to_string();
    let rest = YENC.replace(&file_subject, "").to_string();
    let file_name = QUOTED
        .captures_iter(&rest)
        .last()
        .map(|c| c[1].trim().to_string())
        .or_else(|| BARE_FILE.captures(&rest).map(|c| c[1].to_string()))
        .unwrap_or_default();
    let (file_number, total_files) = FILE_COUNTER
        .captures(&rest)
        .and_then(|c| Some((c[1].parse().ok()?, c[2].parse().ok()?)))
        .unwrap_or((0, 0));
    // The post key: no file name, and the file counter with its total only.
    let mut key = rest.clone();
    if !file_name.is_empty() {
        key = key.replace(&file_name, "");
    }
    let key = FILE_COUNTER.replace(&key, format!("[/{total_files}]").as_str());
    let key = key
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    Some(Article {
        file_subject,
        post_key: key,
        file_name,
        file_number,
        total_files,
        part,
        total_parts,
    })
}

pub fn hash(parts: &[&str]) -> String {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p.as_bytes());
        h.update([0]);
    }
    h.finalize()[..16]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// A file name without what marks its part: `name.part01.rar` → `name`.
fn strip_extensions(name: &str) -> &str {
    let mut name = name.trim();
    while let Some(m) = EXTENSIONS.find(name) {
        if m.start() == 0 {
            break;
        }
        name = &name[..m.start()];
    }
    name
}

fn looks_named(s: &str) -> bool {
    let letters = s.chars().filter(|c| c.is_alphabetic()).count();
    letters >= 3
        && !HEX_NAME.is_match(s)
        && (s.contains('.') || s.contains(' ') || s.contains('_') || s.contains('-'))
}

/// The release's name, from the subject of one of its files and the names
/// of all of them.
pub fn release_name(subject: &str, file_names: &[String]) -> String {
    // The words outside the quotes, without counters and "yEnc".
    let outside = QUOTED.replace_all(subject, " ");
    let outside = YENC.replace(&outside, "");
    let outside = FILE_COUNTER.replace_all(&outside, " ");
    let outside = outside
        .split_whitespace()
        .filter(|w| !w.eq_ignore_ascii_case("yenc"))
        .collect::<Vec<_>>()
        .join(" ");
    let outside = outside
        .trim_matches(|c: char| c.is_whitespace() || "-[]()|:".contains(c))
        .to_string();
    // The most common file name without its extensions.
    let mut counts: Vec<(String, usize)> = Vec::new();
    for f in file_names {
        let base = strip_extensions(f).to_string();
        if base.is_empty() {
            continue;
        }
        match counts.iter_mut().find(|(b, _)| *b == base) {
            Some((_, n)) => *n += 1,
            None => counts.push((base, 1)),
        }
    }
    counts.sort_by(|a, b| b.1.cmp(&a.1).then(b.0.len().cmp(&a.0.len())));
    let from_files = counts
        .into_iter()
        .next()
        .map(|(b, _)| b)
        .unwrap_or_default();
    let named =
        |s: &str| looks_named(s) && (EPISODE.is_match(s) || YEAR.is_match(s) || VIDEO.is_match(s));
    if named(&outside) {
        outside
    } else if named(&from_files) || (looks_named(&from_files) && !looks_named(&outside)) {
        from_files
    } else if !outside.is_empty() {
        outside
    } else if !from_files.is_empty() {
        from_files
    } else {
        subject.to_string()
    }
}

/// What a name is searched by: lower case, words split by single spaces.
pub fn search_name(name: &str) -> String {
    name.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// The Newznab category, season and episode a release name points to.
pub fn classify(name: &str) -> (u32, Option<u32>, Option<u32>) {
    let quality = |uhd: u32, hd: u32, sd: u32| {
        if UHD.is_match(name) {
            uhd
        } else if HD.is_match(name) {
            hd
        } else {
            sd
        }
    };
    if let Some(c) = EPISODE.captures(name) {
        let season = c.get(1).or(c.get(3)).and_then(|m| m.as_str().parse().ok());
        let episode = c.get(2).or(c.get(4)).and_then(|m| m.as_str().parse().ok());
        return (quality(5045, 5040, 5030), season, episode);
    }
    if DAILY.is_match(name) && VIDEO.is_match(name) {
        return (quality(5045, 5040, 5030), None, None);
    }
    if let Some(c) = SEASON_PACK.captures(name).filter(|_| VIDEO.is_match(name)) {
        let season = c.get(1).or(c.get(2)).and_then(|m| m.as_str().parse().ok());
        return (quality(5045, 5040, 5030), season, None);
    }
    if YEAR.is_match(name) && VIDEO.is_match(name) {
        return (quality(2045, 2040, 2030), None, None);
    }
    (8010, None, None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_files_and_parts_of_common_subjects() {
        let a = parse(r#"[01/20] - "Show.Name.S01E02.1080p.WEB.part01.rar" yEnc (3/50)"#).unwrap();
        assert_eq!(
            (a.file_number, a.total_files, a.part, a.total_parts),
            (1, 20, 3, 50)
        );
        assert_eq!(a.file_name, "Show.Name.S01E02.1080p.WEB.part01.rar");
        let b = parse(r#"[02/20] - "Show.Name.S01E02.1080p.WEB.part02.rar" yEnc (1/50)"#).unwrap();
        assert_eq!(
            a.post_key, b.post_key,
            "every file of a post shares the key"
        );
        assert_ne!(a.file_subject, b.file_subject);

        let c =
            parse(r#"Movie.Title.2019.720p.BluRay.x264 [3 of 9] "abc.r01" yEnc (12/100)"#).unwrap();
        assert_eq!((c.file_number, c.total_files), (3, 9));
        assert_eq!(c.file_name, "abc.r01");
        assert!(parse("Re: a question about cars").is_none());
        assert!(
            parse(r#""x.rar" yEnc (5/4)"#).is_none(),
            "part beyond the total"
        );
    }

    #[test]
    fn names_releases_from_the_subject_or_the_files() {
        let files = vec![
            "Show.Name.S01E02.1080p.WEB.part01.rar".to_string(),
            "Show.Name.S01E02.1080p.WEB.vol00+01.par2".to_string(),
        ];
        assert_eq!(
            release_name(
                r#"[01/20] - "Show.Name.S01E02.1080p.WEB.part01.rar" yEnc"#,
                &files
            ),
            "Show.Name.S01E02.1080p.WEB"
        );
        let hidden = vec!["a1b2c3d4e5f6a7b8c9d0.part01.rar".to_string()];
        assert_eq!(
            release_name(
                r#"Movie.Title.2019.720p.BluRay.x264 [3/9] "a1b2c3d4e5f6a7b8c9d0.part01.rar" yEnc"#,
                &hidden
            ),
            "Movie.Title.2019.720p.BluRay.x264"
        );
        assert_eq!(
            search_name("Show.Name.S01E02.1080p"),
            "show name s01e02 1080p"
        );
    }

    #[test]
    fn guesses_categories_seasons_and_episodes() {
        assert_eq!(
            classify("Show.Name.S01E02.1080p.WEB"),
            (5040, Some(1), Some(2))
        );
        assert_eq!(classify("Show Name 3x07 HDTV"), (5030, Some(3), Some(7)));
        assert_eq!(
            classify("Show.Name.S02.2160p.WEB-DL"),
            (5045, Some(2), None)
        );
        assert_eq!(
            classify("Movie.Title.2019.720p.BluRay.x264"),
            (2040, None, None)
        );
        assert_eq!(classify("Some.Album.2019.FLAC"), (8010, None, None));
    }
}
