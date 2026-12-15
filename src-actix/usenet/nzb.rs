//! NZB files: which articles make up which files.

use md5::{Digest, Md5};
use quick_xml::events::Event;
use quick_xml::reader::Reader;

/// One article of a file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Segment {
    pub number: u32,
    pub bytes: u64,
    pub message_id: String,
}

#[derive(Debug, Clone)]
pub struct NzbFile {
    pub subject: String,
    pub poster: String,
    /// Unix time the file was posted.
    pub date: i64,
    pub groups: Vec<String>,
    /// Sorted by number, duplicates removed.
    pub segments: Vec<Segment>,
    /// The name from the subject (or the subject itself when it has none).
    pub name: String,
}

impl NzbFile {
    pub fn bytes(&self) -> u64 {
        self.segments.iter().map(|s| s.bytes).sum()
    }
}

#[derive(Debug, Clone, Default)]
pub struct Nzb {
    pub files: Vec<NzbFile>,
    /// `<meta type="password">`
    pub password: Option<String>,
    /// `<meta type="category">`
    pub category: Option<String>,
    /// `<meta type="name">` (or `title`)
    pub name: Option<String>,
}

impl Nzb {
    #[cfg(test)]
    pub fn segment_count(&self) -> usize {
        self.files.iter().map(|f| f.segments.len()).sum()
    }

    /// Identifies the same post however the NZB was formatted: an MD5 over
    /// every message id, file by file.
    pub fn hash(&self) -> String {
        let mut md5 = Md5::new();
        for f in &self.files {
            for s in &f.segments {
                md5.update(s.message_id.as_bytes());
                md5.update(b"\n");
            }
        }
        md5.finalize().iter().map(|b| format!("{b:02x}")).collect()
    }
}

#[derive(Debug, thiserror::Error)]
pub enum NzbError {
    #[error("not a valid NZB: {0}")]
    Xml(String),
    #[error("the NZB lists no files")]
    Empty,
}

/// Parse an NZB document. Files without segments are dropped; segments are
/// sorted and de-duplicated.
pub fn parse(data: &[u8]) -> Result<Nzb, NzbError> {
    let mut reader = Reader::from_reader(data);
    reader.config_mut().trim_text(true);
    let mut buf = Vec::new();
    let mut nzb = Nzb::default();
    let mut file: Option<NzbFile> = None;
    let mut segment: Option<(u32, u64)> = None;
    let mut meta: Option<String> = None;
    let mut in_group = false;
    let mut text = String::new();
    let mut seen_root = false;

    loop {
        let event = reader
            .read_event_into(&mut buf)
            .map_err(|e| NzbError::Xml(e.to_string()))?;
        match event {
            Event::Start(e) | Event::Empty(e) if e.local_name().as_ref() == b"nzb" => {
                seen_root = true;
            }
            Event::Start(e) => match e.local_name().as_ref() {
                b"file" => {
                    let mut f = NzbFile {
                        subject: String::new(),
                        poster: String::new(),
                        date: 0,
                        groups: Vec::new(),
                        segments: Vec::new(),
                        name: String::new(),
                    };
                    for a in e.attributes().flatten() {
                        let v = a
                            .decode_and_unescape_value(reader.decoder())
                            .map(|v| v.into_owned())
                            .unwrap_or_default();
                        match a.key.local_name().as_ref() {
                            b"subject" => f.subject = v,
                            b"poster" => f.poster = v,
                            b"date" => f.date = v.trim().parse().unwrap_or(0),
                            _ => {}
                        }
                    }
                    file = Some(f);
                }
                b"segment" => {
                    let mut number = 0u32;
                    let mut bytes = 0u64;
                    for a in e.attributes().flatten() {
                        let v = String::from_utf8_lossy(&a.value).into_owned();
                        match a.key.local_name().as_ref() {
                            b"number" => number = v.trim().parse().unwrap_or(0),
                            b"bytes" => bytes = v.trim().parse().unwrap_or(0),
                            _ => {}
                        }
                    }
                    segment = Some((number, bytes));
                    text.clear();
                }
                b"group" => {
                    in_group = true;
                    text.clear();
                }
                b"meta" => {
                    meta = e
                        .attributes()
                        .flatten()
                        .find(|a| a.key.local_name().as_ref() == b"type")
                        .map(|a| String::from_utf8_lossy(&a.value).to_lowercase());
                    text.clear();
                }
                _ => {}
            },
            Event::Text(t) => {
                let decoded = t.decode().map_err(|e| NzbError::Xml(e.to_string()))?;
                let unescaped = quick_xml::escape::unescape(&decoded)
                    .map_err(|e| NzbError::Xml(e.to_string()))?;
                text.push_str(&unescaped);
            }
            Event::GeneralRef(r) => {
                // Entity references arrive as their own events.
                let name = String::from_utf8_lossy(&r).into_owned();
                if let Ok(s) = quick_xml::escape::unescape(&format!("&{name};")) {
                    text.push_str(&s);
                }
            }
            Event::CData(t) => text.push_str(&String::from_utf8_lossy(&t)),
            Event::End(e) => match e.local_name().as_ref() {
                b"segment" => {
                    if let (Some((number, bytes)), Some(f)) = (segment.take(), file.as_mut()) {
                        let id = text
                            .trim()
                            .trim_start_matches('<')
                            .trim_end_matches('>')
                            .to_string();
                        if !id.is_empty() {
                            f.segments.push(Segment {
                                number,
                                bytes,
                                message_id: id,
                            });
                        }
                    }
                }
                b"group" => {
                    if in_group && let Some(f) = file.as_mut() {
                        let g = text.trim().to_string();
                        if !g.is_empty() {
                            f.groups.push(g);
                        }
                    }
                    in_group = false;
                }
                b"meta" => {
                    let value = text.trim().to_string();
                    if !value.is_empty() {
                        match meta.as_deref() {
                            Some("password") => nzb.password = Some(value),
                            Some("category") => nzb.category = Some(value),
                            Some("name") | Some("title") => nzb.name = Some(value),
                            _ => {}
                        }
                    }
                    meta = None;
                }
                b"file" => {
                    if let Some(mut f) = file.take() {
                        f.segments.sort_by_key(|s| s.number);
                        f.segments.dedup_by_key(|s| s.number);
                        if !f.segments.is_empty() {
                            f.name = name_from_subject(&f.subject);
                            nzb.files.push(f);
                        }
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
        return Err(NzbError::Xml("no <nzb> element".into()));
    }
    if nzb.files.is_empty() {
        return Err(NzbError::Empty);
    }
    // par2 index first among par2 files, then by name, so downloads run in a
    // predictable order (rar volumes in sequence for direct unpack).
    nzb.files.sort_by_cached_key(|f| natural_key(&f.name));
    Ok(nzb)
}

/// The file name a poster put in a subject: the text in double quotes, or
/// else the part before "yEnc", or the whole subject.
pub fn name_from_subject(subject: &str) -> String {
    if let Some(start) = subject.find('"')
        && let Some(len) = subject[start + 1..].find('"')
    {
        let name = subject[start + 1..start + 1 + len].trim();
        if !name.is_empty() {
            return sanitize_file_name(name);
        }
    }
    let base = match subject.to_ascii_lowercase().find("yenc") {
        Some(pos) => &subject[..pos],
        None => subject,
    };
    // Drop a trailing "(1/20)" or "[01/20]" counter.
    let base = base.trim();
    let base = base
        .rsplit_once(' ')
        .filter(|(_, last)| is_counter(last))
        .map_or(base, |(head, _)| head)
        .trim();
    let base = base.rsplit(" - ").next().unwrap_or(base).trim();
    sanitize_file_name(if base.is_empty() { subject } else { base })
}

fn is_counter(s: &str) -> bool {
    let inner = s.trim_matches(|c| c == '(' || c == ')' || c == '[' || c == ']');
    inner.split_once('/').is_some_and(|(a, b)| {
        !a.is_empty()
            && !b.is_empty()
            && a.chars().all(|c| c.is_ascii_digit())
            && b.chars().all(|c| c.is_ascii_digit())
    })
}

/// Make a name safe to use as one path component on every OS.
pub fn sanitize_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let cleaned = cleaned.trim().trim_end_matches(['.', ' ']).to_string();
    let cleaned = if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        "unnamed".to_string()
    } else {
        cleaned
    };
    // Windows reserves these names whatever the extension.
    let stem = cleaned.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit());
    let mut out = if reserved {
        format!("_{cleaned}")
    } else {
        cleaned
    };
    // Keep names under common file system limits.
    while out.len() > 240 {
        out.pop();
    }
    out
}

/// Sort key that orders "part2" before "part10".
fn natural_key(name: &str) -> Vec<(String, u64)> {
    let lower = name.to_lowercase();
    let mut out = Vec::new();
    let mut text = String::new();
    let mut digits = String::new();
    for c in lower.chars() {
        if c.is_ascii_digit() {
            digits.push(c);
        } else {
            if !digits.is_empty() {
                out.push((
                    std::mem::take(&mut text),
                    digits.parse().unwrap_or(u64::MAX),
                ));
                digits.clear();
            }
            text.push(c);
        }
    }
    out.push((text, digits.parse().unwrap_or(0)));
    out
}

#[cfg(test)]
pub fn build(files: &[(&str, Vec<(&str, u64)>)], password: Option<&str>) -> Vec<u8> {
    let mut x = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<nzb xmlns=\"http://www.newzbin.com/DTD/2003/nzb\">\n<head>\n",
    );
    if let Some(p) = password {
        x.push_str(&format!("<meta type=\"password\">{p}</meta>\n"));
    }
    x.push_str("</head>\n");
    for (name, segs) in files {
        x.push_str(&format!(
            "<file poster=\"t@t\" date=\"1700000000\" subject=\"test &quot;{name}&quot; yEnc (1/{})\">\n<groups><group>alt.binaries.test</group></groups>\n<segments>\n",
            segs.len()
        ));
        for (i, (id, bytes)) in segs.iter().enumerate() {
            x.push_str(&format!(
                "<segment bytes=\"{bytes}\" number=\"{}\">{id}</segment>\n",
                i + 1
            ));
        }
        x.push_str("</segments>\n</file>\n");
    }
    x.push_str("</nzb>\n");
    x.into_bytes()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"<?xml version="1.0" encoding="iso-8859-1" ?>
<!DOCTYPE nzb PUBLIC "-//newzBin//DTD NZB 1.1//EN" "http://www.newzbin.com/DTD/nzb/nzb-1.1.dtd">
<nzb xmlns="http://www.newzbin.com/DTD/2003/nzb">
 <head>
   <meta type="title">Some Show S01E01</meta>
   <meta type="password">p&amp;ss</meta>
   <meta type="category">TV</meta>
 </head>
 <file poster="Joe &lt;joe@example.com&gt;" date="1071674882" subject="Here's your file!  abc-mr2a.r01 (1/2)">
   <groups><group>alt.binaries.newzbin</group><group>alt.binaries.mojo</group></groups>
   <segments>
     <segment bytes="102394" number="2">123456789abcdef@news.example.com</segment>
     <segment bytes="102394" number="1">&lt;987654321fedbca@news.example.com&gt;</segment>
     <segment bytes="102394" number="1">duplicate@news.example.com</segment>
   </segments>
 </file>
 <file poster="x" date="1" subject="[1/3] - &quot;show.part10.rar&quot; yEnc (1/1)">
   <groups><group>a.b</group></groups>
   <segments><segment bytes="10" number="1">a@b</segment></segments>
 </file>
 <file poster="x" date="1" subject="[2/3] - &quot;show.part2.rar&quot; yEnc (1/1)">
   <groups><group>a.b</group></groups>
   <segments><segment bytes="10" number="1">c@d</segment></segments>
 </file>
 <file poster="x" date="1" subject="empty"><groups/><segments/></file>
</nzb>"#;

    #[test]
    fn parses_meta_files_and_segments() {
        let nzb = parse(SAMPLE.as_bytes()).unwrap();
        assert_eq!(nzb.name.as_deref(), Some("Some Show S01E01"));
        assert_eq!(nzb.password.as_deref(), Some("p&ss"));
        assert_eq!(nzb.category.as_deref(), Some("TV"));
        assert_eq!(nzb.files.len(), 3, "the file without segments is dropped");

        let first = nzb
            .files
            .iter()
            .find(|f| f.subject.starts_with("Here"))
            .unwrap();
        assert_eq!(first.poster, "Joe <joe@example.com>");
        assert_eq!(first.date, 1071674882);
        assert_eq!(first.groups.len(), 2);
        assert_eq!(first.segments.len(), 2, "duplicate segment numbers removed");
        assert_eq!(
            first.segments[0].message_id,
            "987654321fedbca@news.example.com"
        );
        assert_eq!(first.segments[0].number, 1);
        assert_eq!(nzb.segment_count(), 4);

        let names: Vec<_> = nzb.files.iter().map(|f| f.name.as_str()).collect();
        let p2 = names.iter().position(|n| *n == "show.part2.rar").unwrap();
        let p10 = names.iter().position(|n| *n == "show.part10.rar").unwrap();
        assert!(p2 < p10, "natural order: {names:?}");
    }

    #[test]
    fn hash_ignores_formatting() {
        let a = build(&[("a.bin", vec![("x@y", 5)])], None);
        let b = String::from_utf8(a.clone())
            .unwrap()
            .replace('\n', "\r\n  ");
        assert_eq!(
            parse(&a).unwrap().hash(),
            parse(b.as_bytes()).unwrap().hash()
        );
    }

    #[test]
    fn rejects_garbage() {
        assert!(parse(b"<html><body>Not found</body></html>").is_err());
        assert!(matches!(parse(b"<nzb></nzb>"), Err(NzbError::Empty)));
    }

    #[test]
    fn names_from_subjects() {
        assert_eq!(
            name_from_subject("[01/10] - \"movie.part01.rar\" yEnc (1/50)"),
            "movie.part01.rar"
        );
        assert_eq!(
            name_from_subject("Some post - movie.nfo yEnc (1/1)"),
            "movie.nfo"
        );
        assert_eq!(name_from_subject("abc-mr2a.r01 (1/2)"), "abc-mr2a.r01");
        assert_eq!(
            name_from_subject("\"../../etc/passwd\""),
            ".._.._etc_passwd"
        );
        assert_eq!(sanitize_file_name("CON.txt"), "_CON.txt");
        assert_eq!(sanitize_file_name("name. "), "name");
    }
}
