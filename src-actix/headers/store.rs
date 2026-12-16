//! The header index in the database: headers become parts of files
//! (binaries) of posts (collections), and finished posts become releases
//! with an NZB. All of it runs inside `Db::write` / `Db::read` closures.

use std::collections::HashMap;
use std::io::{Read, Write};

use rusqlite::{Connection, OptionalExtension, ToSql, params};
use serde::Serialize;

use super::subject;
use crate::config::models::HeaderIndexConfig;
use crate::indexers::newznab::{Query, Release, SearchKind};

/// A post nobody added to for this long is finished, complete or not.
pub const STALE_SECS: i64 = 2 * 3600;
/// An unfinished post this old is given up on.
pub const ABANDON_SECS: i64 = 48 * 3600;

/// One line of an XOVER answer.
#[derive(Debug, Clone)]
pub struct Header {
    pub subject: String,
    pub poster: String,
    pub posted: i64,
    pub message_id: String,
    pub bytes: u64,
}

/// A header date. Posters often get the weekday wrong or add a zone
/// comment, so without either is tried too.
fn post_date(s: &str) -> Option<i64> {
    let s = s.trim();
    let s = s.split(" (").next().unwrap_or(s);
    chrono::DateTime::parse_from_rfc2822(s)
        .or_else(|_| {
            chrono::DateTime::parse_from_rfc2822(s.split_once(", ").map_or(s, |(_, rest)| rest))
        })
        .map(|d| d.timestamp())
        .ok()
}

/// Read an XOVER block: number, subject, from, date, message id,
/// references, bytes, lines; tab separated.
pub fn parse_overview(block: &[u8], now: i64) -> Vec<Header> {
    String::from_utf8_lossy(block)
        .lines()
        .filter_map(|line| {
            let f: Vec<&str> = line.split('\t').collect();
            if f.len() < 7 {
                return None;
            }
            let posted = post_date(f[3]).unwrap_or(now);
            f[0].trim().parse::<u64>().ok()?;
            Some(Header {
                subject: f[1].to_string(),
                poster: f[2].trim().to_string(),
                posted,
                message_id: f[4]
                    .trim()
                    .trim_start_matches('<')
                    .trim_end_matches('>')
                    .to_string(),
                bytes: f[6].trim().parse().unwrap_or(0),
            })
            .filter(|h| !h.message_id.is_empty())
        })
        .collect()
}

/// Add headers to the posts being put together. Returns how many were
/// parts of binary posts.
pub fn ingest(
    tx: &rusqlite::Transaction,
    group: &str,
    headers: &[Header],
    now: i64,
) -> rusqlite::Result<usize> {
    let mut collections: HashMap<String, i64> = HashMap::new();
    let mut binaries: HashMap<String, i64> = HashMap::new();
    let mut add_collection = tx.prepare_cached(
        "INSERT INTO header_collections (hash, group_name, subject, poster, total_files, posted, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (hash) DO UPDATE SET updated_at = excluded.updated_at, posted = min(posted, excluded.posted)
         RETURNING id",
    )?;
    let mut add_binary = tx.prepare_cached(
        "INSERT INTO header_binaries (collection_id, hash, name, subject, file_number, total_parts)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (hash) DO UPDATE SET total_parts = max(total_parts, excluded.total_parts)
         RETURNING id",
    )?;
    let mut add_part = tx.prepare_cached(
        "INSERT OR IGNORE INTO header_parts (binary_id, part, message_id, bytes) VALUES (?1, ?2, ?3, ?4)",
    )?;
    let mut count = 0;
    for h in headers {
        let Some(a) = subject::parse(&h.subject) else {
            continue;
        };
        let post = subject::hash(&[group, &h.poster, &a.post_key, &a.total_files.to_string()]);
        let collection = match collections.get(&post) {
            Some(id) => *id,
            None => {
                let id: i64 = add_collection.query_row(
                    params![
                        post,
                        group,
                        a.file_subject,
                        h.poster,
                        a.total_files,
                        h.posted,
                        now
                    ],
                    |r| r.get(0),
                )?;
                collections.insert(post.clone(), id);
                id
            }
        };
        let file = subject::hash(&[&post, &a.file_subject, &a.total_parts.to_string()]);
        let binary = match binaries.get(&file) {
            Some(id) => *id,
            None => {
                let id: i64 = add_binary.query_row(
                    params![
                        collection,
                        file,
                        a.file_name,
                        a.file_subject,
                        a.file_number,
                        a.total_parts
                    ],
                    |r| r.get(0),
                )?;
                binaries.insert(file, id);
                id
            }
        };
        add_part.execute(params![binary, a.part, h.message_id, h.bytes as i64])?;
        count += 1;
    }
    Ok(count)
}

fn xml(s: &str) -> String {
    s.chars().filter(|c| !c.is_control() || *c == '\t').fold(
        String::with_capacity(s.len()),
        |mut out, c| {
            match c {
                '&' => out.push_str("&amp;"),
                '<' => out.push_str("&lt;"),
                '>' => out.push_str("&gt;"),
                '"' => out.push_str("&quot;"),
                '\'' => out.push_str("&apos;"),
                c => out.push(c),
            }
            out
        },
    )
}

struct File {
    subject: String,
    total_parts: u32,
    segments: Vec<(u32, String, u64)>,
}

fn nzb_xml(name: &str, group: &str, poster: &str, posted: i64, files: &[File]) -> String {
    let mut x = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE nzb PUBLIC \"-//newzBin//DTD NZB 1.1//EN\" \"http://www.newzbin.com/DTD/nzb/nzb-1.1.dtd\">\n<nzb xmlns=\"http://www.newzbin.com/DTD/2003/nzb\">\n",
    );
    x.push_str(&format!(
        "<head><meta type=\"name\">{}</meta></head>\n",
        xml(name)
    ));
    for f in files {
        x.push_str(&format!(
            "<file poster=\"{}\" date=\"{posted}\" subject=\"{}\">\n<groups><group>{}</group></groups>\n<segments>\n",
            xml(poster),
            xml(&format!("{} (1/{})", f.subject, f.total_parts)),
            xml(group)
        ));
        for (number, id, bytes) in &f.segments {
            x.push_str(&format!(
                "<segment bytes=\"{bytes}\" number=\"{number}\">{}</segment>\n",
                xml(id)
            ));
        }
        x.push_str("</segments>\n</file>\n");
    }
    x.push_str("</nzb>\n");
    x
}

fn gzip(data: &[u8]) -> std::io::Result<Vec<u8>> {
    let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    e.write_all(data)?;
    e.finish()
}

pub fn gunzip(data: &[u8]) -> std::io::Result<Vec<u8>> {
    let mut out = Vec::new();
    flate2::read::GzDecoder::new(data).read_to_end(&mut out)?;
    Ok(out)
}

#[derive(Debug, Default, Clone, Copy, Serialize)]
pub struct Made {
    pub releases: usize,
    /// Too small, or never finished.
    pub dropped: usize,
}

struct Candidate {
    id: i64,
    hash: String,
    group: String,
    subject: String,
    poster: String,
    total_files: i64,
    posted: i64,
    updated_at: i64,
    files: i64,
    wanted: i64,
    found: i64,
}

/// Turn the finished posts into releases, and give up on the abandoned ones.
pub fn make_releases(
    c: &mut Connection,
    cfg: &HeaderIndexConfig,
    now: i64,
) -> rusqlite::Result<Made> {
    let mut made = Made::default();
    let mut after = 0i64;
    loop {
        let page: Vec<Candidate> = {
            let mut q = c.prepare_cached(
                "SELECT c.id, c.hash, c.group_name, c.subject, c.poster, c.total_files, c.posted, c.updated_at,
                        (SELECT count(*) FROM header_binaries b WHERE b.collection_id = c.id),
                        (SELECT coalesce(sum(b.total_parts), 0) FROM header_binaries b WHERE b.collection_id = c.id),
                        (SELECT count(*) FROM header_parts p JOIN header_binaries b ON b.id = p.binary_id WHERE b.collection_id = c.id)
                 FROM header_collections c WHERE c.id > ?1 ORDER BY c.id LIMIT 500",
            )?;
            q.query_map([after], |r| {
                Ok(Candidate {
                    id: r.get(0)?,
                    hash: r.get(1)?,
                    group: r.get(2)?,
                    subject: r.get(3)?,
                    poster: r.get(4)?,
                    total_files: r.get(5)?,
                    posted: r.get(6)?,
                    updated_at: r.get(7)?,
                    files: r.get(8)?,
                    wanted: r.get(9)?,
                    found: r.get(10)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?
        };
        let Some(last) = page.last() else {
            break;
        };
        after = last.id;
        let tx = c.transaction()?;
        for cand in page {
            let idle = now - cand.updated_at;
            let file_share = if cand.total_files > 0 {
                (cand.files as f64 / cand.total_files as f64).min(1.0)
            } else {
                1.0
            };
            let part_share = if cand.wanted > 0 {
                cand.found as f64 / cand.wanted as f64
            } else {
                0.0
            };
            let completion = (file_share * part_share * 100.0).min(100.0);
            let all_files = if cand.total_files > 0 {
                cand.files >= cand.total_files
            } else {
                idle >= STALE_SECS
            };
            let complete = all_files && cand.found >= cand.wanted;
            let ready = complete || (idle >= STALE_SECS && completion >= cfg.min_completion as f64);
            if !ready {
                if idle >= ABANDON_SECS {
                    tx.execute("DELETE FROM header_collections WHERE id = ?1", [cand.id])?;
                    made.dropped += 1;
                }
                continue;
            }
            let mut files: Vec<(i64, String, String, u32)> = {
                let mut q = tx.prepare_cached(
                    "SELECT id, name, subject, total_parts FROM header_binaries WHERE collection_id = ?1 ORDER BY file_number, name",
                )?;
                q.query_map([cand.id], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                })?
                .collect::<rusqlite::Result<_>>()?
            };
            let mut nzb_files = Vec::with_capacity(files.len());
            let mut size = 0u64;
            for (id, _, subject, total_parts) in &files {
                let mut q = tx.prepare_cached("SELECT part, message_id, bytes FROM header_parts WHERE binary_id = ?1 ORDER BY part")?;
                let segments: Vec<(u32, String, u64)> = q
                    .query_map([id], |r| {
                        Ok((r.get(0)?, r.get(1)?, r.get::<_, i64>(2)? as u64))
                    })?
                    .collect::<rusqlite::Result<_>>()?;
                size += segments.iter().map(|s| s.2).sum::<u64>();
                nzb_files.push(File {
                    subject: subject.clone(),
                    total_parts: *total_parts,
                    segments,
                });
            }
            tx.execute("DELETE FROM header_collections WHERE id = ?1", [cand.id])?;
            if size < cfg.min_size_mb as u64 * 1024 * 1024 {
                made.dropped += 1;
                continue;
            }
            let names: Vec<String> = files.drain(..).map(|f| f.1).collect();
            let name = subject::release_name(&cand.subject, &names);
            let (category, season, episode) = subject::classify(&name);
            let nzb =
                gzip(nzb_xml(&name, &cand.group, &cand.poster, cand.posted, &nzb_files).as_bytes())
                    .map_err(|e| rusqlite::Error::ToSqlConversionFailure(Box::new(e)))?;
            let added = tx.execute(
                "INSERT INTO header_releases (guid, name, search_name, group_name, poster, posted, added_at, size, files, completion, category, season, episode, nzb)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)
                 ON CONFLICT (guid) DO NOTHING",
                params![
                    cand.hash,
                    name,
                    format!(" {} ", subject::search_name(&name)),
                    cand.group,
                    cand.poster,
                    cand.posted,
                    now,
                    size as i64,
                    nzb_files.len() as i64,
                    completion,
                    category,
                    season,
                    episode,
                    nzb
                ],
            )?;
            made.releases += added;
        }
        tx.commit()?;
    }
    Ok(made)
}

/// A release, as the browser sees it.
#[derive(Debug, Clone, Serialize)]
pub struct ReleaseRow {
    pub id: i64,
    pub guid: String,
    pub name: String,
    pub group: String,
    pub poster: String,
    pub posted: i64,
    pub added_at: i64,
    pub size: u64,
    pub files: u32,
    pub completion: f64,
    pub category: u32,
    pub season: Option<u32>,
    pub episode: Option<u32>,
    pub grabs: u32,
}

/// What to look for.
#[derive(Debug, Default, Clone)]
pub struct Find {
    pub text: Option<String>,
    pub season: Option<u32>,
    pub episode: Option<u32>,
    pub categories: Vec<u32>,
    pub kind: Option<SearchKind>,
}

impl From<&Query> for Find {
    fn from(q: &Query) -> Self {
        Self {
            text: q.q.clone(),
            season: q.season,
            episode: q.ep,
            categories: q.categories.clone(),
            kind: q.kind,
        }
    }
}

/// Matching releases, newest first, and how many match in all.
pub fn find(
    c: &Connection,
    f: &Find,
    limit: u32,
    offset: u32,
) -> rusqlite::Result<(u64, Vec<ReleaseRow>)> {
    let mut wheres: Vec<String> = Vec::new();
    let mut args: Vec<Box<dyn ToSql>> = Vec::new();
    if let Some(text) = &f.text {
        for word in subject::search_name(text)
            .split(' ')
            .filter(|w| !w.is_empty())
            .take(12)
        {
            wheres.push("search_name LIKE ?".into());
            args.push(Box::new(format!("% {word}%")));
        }
    }
    if let Some(s) = f.season {
        wheres.push("season = ?".into());
        args.push(Box::new(s));
    }
    if let Some(e) = f.episode {
        wheres.push("episode = ?".into());
        args.push(Box::new(e));
    }
    if !f.categories.is_empty() {
        let list = f
            .categories
            .iter()
            .map(|c| c.to_string())
            .collect::<Vec<_>>()
            .join(",");
        wheres.push(format!(
            "(category IN ({list}) OR (category / 1000) * 1000 IN ({list}))"
        ));
    } else {
        match f.kind {
            Some(SearchKind::Tv) => wheres.push("category BETWEEN 5000 AND 5999".into()),
            Some(SearchKind::Movie) => wheres.push("category BETWEEN 2000 AND 2999".into()),
            _ => {}
        }
    }
    let filter = if wheres.is_empty() {
        String::new()
    } else {
        format!("WHERE {}", wheres.join(" AND "))
    };
    let refs: Vec<&dyn ToSql> = args.iter().map(|a| a.as_ref()).collect();
    let total: i64 = c.query_row(
        &format!("SELECT count(*) FROM header_releases {filter}"),
        refs.as_slice(),
        |r| r.get(0),
    )?;
    let mut q = c.prepare(&format!(
        "SELECT id, guid, name, group_name, poster, posted, added_at, size, files, completion, category, season, episode, grabs
         FROM header_releases {filter} ORDER BY posted DESC, id DESC LIMIT {limit} OFFSET {offset}"
    ))?;
    let rows = q
        .query_map(refs.as_slice(), |r| {
            Ok(ReleaseRow {
                id: r.get(0)?,
                guid: r.get(1)?,
                name: r.get(2)?,
                group: r.get(3)?,
                poster: r.get(4)?,
                posted: r.get(5)?,
                added_at: r.get(6)?,
                size: r.get::<_, i64>(7)? as u64,
                files: r.get(8)?,
                completion: r.get(9)?,
                category: r.get(10)?,
                season: r.get(11)?,
                episode: r.get(12)?,
                grabs: r.get(13)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok((total as u64, rows))
}

/// Where a local release's NZB comes from, in an indexer result's link.
pub const LINK_PREFIX: &str = "playarr-headers:";

impl ReleaseRow {
    /// As an indexer search result.
    pub fn to_release(&self) -> Release {
        Release {
            title: self.name.clone(),
            guid: self.guid.clone(),
            link: format!("{LINK_PREFIX}{}", self.id),
            info_url: None,
            size: self.size,
            published: Some(self.posted),
            categories: vec![self.category],
            grabs: Some(self.grabs),
            files: Some(self.files),
            poster: Some(self.poster.clone()),
            group: Some(self.group.clone()),
            imdb_id: None,
            tvdb_id: None,
            tmdb_id: None,
            season: self.season.map(|s| s.to_string()),
            episode: self.episode.map(|e| e.to_string()),
            password: false,
        }
    }
}

/// A release's name and NZB, counting a grab.
pub fn take_nzb(c: &mut Connection, id: i64) -> rusqlite::Result<Option<(String, Vec<u8>)>> {
    let found: Option<(String, Vec<u8>)> = c
        .query_row(
            "SELECT name, nzb FROM header_releases WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if found.is_some() {
        c.execute(
            "UPDATE header_releases SET grabs = grabs + 1 WHERE id = ?1",
            [id],
        )?;
    }
    Ok(found)
}

#[derive(Debug, Default, Clone, Serialize)]
pub struct Stats {
    /// Posts still being put together.
    pub collections: u64,
    pub binaries: u64,
    pub parts: u64,
    pub releases: u64,
    /// What all the releases add up to.
    pub release_bytes: u64,
}

pub fn stats(c: &Connection) -> rusqlite::Result<Stats> {
    let count = |sql: &str| {
        c.query_row(sql, [], |r| r.get::<_, i64>(0))
            .map(|n| n as u64)
    };
    Ok(Stats {
        collections: count("SELECT count(*) FROM header_collections")?,
        binaries: count("SELECT count(*) FROM header_binaries")?,
        parts: count("SELECT count(*) FROM header_parts")?,
        releases: count("SELECT count(*) FROM header_releases")?,
        release_bytes: count("SELECT coalesce(sum(size), 0) FROM header_releases")?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn header(number: u64, subject: &str, bytes: u64) -> Header {
        Header {
            subject: subject.into(),
            poster: "poster <p@example.com>".into(),
            posted: 1_700_000_000,
            message_id: format!("part{number}@example"),
            bytes,
        }
    }

    #[test]
    fn complete_posts_become_releases_with_an_nzb_the_downloader_reads() {
        let db = crate::db::Db::open_temporary().unwrap();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let cfg = HeaderIndexConfig {
            min_size_mb: 1,
            ..Default::default()
        };
        let mb = 1024 * 1024;
        let mut headers = Vec::new();
        let mut n = 0;
        for file in 1..=2 {
            for part in 1..=3 {
                n += 1;
                headers.push(header(
                    n,
                    &format!(r#"[{file:02}/02] - "Show.Name.S01E02.1080p.WEB.part0{file}.rar" yEnc ({part}/3)"#),
                    mb,
                ));
            }
        }
        // One part of an unfinished post, and a chat message.
        headers.push(header(100, r#"[1/5] - "other.rar" yEnc (1/9)"#, mb));
        headers.push(header(101, "Re: hello", 10));
        let made = rt.block_on(db.write(move |c| {
            let tx = c.transaction()?;
            let added = ingest(&tx, "alt.binaries.test", &headers, 1_700_000_100)?;
            assert_eq!(added, 7);
            tx.commit()?;
            make_releases(c, &cfg, 1_700_000_200)
        }));
        let made = made.unwrap();
        assert_eq!((made.releases, made.dropped), (1, 0));

        let (total, rows) = rt
            .block_on(db.read(|c| {
                find(
                    c,
                    &Find {
                        text: Some("show name".into()),
                        season: Some(1),
                        ..Default::default()
                    },
                    10,
                    0,
                )
            }))
            .unwrap();
        assert_eq!(total, 1);
        let r = &rows[0];
        assert_eq!(r.name, "Show.Name.S01E02.1080p.WEB");
        assert_eq!(
            (r.files, r.size, r.category, r.episode),
            (2, 6 * mb, 5040, Some(2))
        );
        assert_eq!(r.completion, 100.0);
        let none = rt
            .block_on(db.read(|c| {
                find(
                    c,
                    &Find {
                        text: Some("movie".into()),
                        ..Default::default()
                    },
                    10,
                    0,
                )
            }))
            .unwrap();
        assert_eq!(none.0, 0);

        let id = r.id;
        let (_, nzb) = rt
            .block_on(db.write(move |c| take_nzb(c, id)))
            .unwrap()
            .unwrap();
        let nzb = crate::usenet::nzb::parse(&gunzip(&nzb).unwrap()).unwrap();
        assert_eq!(nzb.files.len(), 2);
        assert_eq!(nzb.files[0].segments.len(), 3);

        // The unfinished post goes once abandoned.
        let later = rt
            .block_on(db.write(move |c| {
                make_releases(
                    c,
                    &HeaderIndexConfig::default(),
                    1_700_000_100 + ABANDON_SECS,
                )
            }))
            .unwrap();
        assert_eq!(later.dropped, 1);
        let stats = rt.block_on(db.read(stats)).unwrap();
        assert_eq!((stats.collections, stats.parts, stats.releases), (0, 0, 1));
    }

    #[test]
    fn reads_overview_lines() {
        let block = b"5\t[1/2] - \"a.rar\" yEnc (1/3)\tme <m@x>\tSat, 14 Dec 2026 10:00:00 +0000\t<id5@x>\t\t750000\t5000\r\nbroken line\r\n";
        let h = parse_overview(block, 0);
        assert_eq!(h.len(), 1);
        assert_eq!((h[0].message_id.as_str(), h[0].bytes), ("id5@x", 750000));
        assert!(h[0].posted > 1_700_000_000);
    }
}
