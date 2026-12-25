//! Making sense of a download's files: par2 files and archives that lost
//! their extension, obfuscated names, samples, and files nobody wants
//! (programs posing as videos).

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use super::queue::FileKind;

const MEDIA: &[&str] = &[
    "mkv", "mp4", "m4v", "avi", "mov", "wmv", "ts", "mpg", "mpeg", "webm", "flv",
];

/// Parts of disc folders and archives, whose names mean something.
const KEEP_NAMES: &[&str] = &[
    "vob", "ifo", "bup", "m2ts", "mts", "cpi", "clpi", "mpl", "mpls", "bdm", "bdmv", "rar", "par2",
    "7z", "zip",
];

/// Lower-case extension, without the dot.
fn extension(name: &str) -> String {
    Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default()
}

fn file_name(path: &Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Whether a name ends in one of the unwanted extensions (with or without
/// their dot, in any case).
pub fn is_unwanted(name: &str, unwanted: &[String]) -> bool {
    let ext = extension(&name.replace('\\', "/"));
    !ext.is_empty()
        && unwanted
            .iter()
            .any(|u| u.trim().trim_start_matches('.').eq_ignore_ascii_case(&ext))
}

/// Whether the extension says nothing about the file.
pub(super) fn no_real_extension(name: &str) -> bool {
    let ext = extension(name);
    ext.is_empty() || ext.len() > 4 || !ext.chars().all(|c| c.is_ascii_alphanumeric())
}

fn head(path: &Path) -> Option<[u8; 16]> {
    let mut buf = [0u8; 16];
    File::open(path).ok()?.read_exact(&mut buf).ok()?;
    Some(buf)
}

/// Count the recovery blocks in a par2 file, reading only packet headers.
fn recovery_blocks(path: &Path) -> std::io::Result<u32> {
    let mut f = File::open(path)?;
    let len = f.metadata()?.len();
    let (mut pos, mut blocks) = (0u64, 0);
    let mut header = [0u8; 64];
    while pos + 64 <= len {
        f.seek(SeekFrom::Start(pos))?;
        f.read_exact(&mut header)?;
        let size = u64::from_le_bytes(header[8..16].try_into().unwrap_or_default());
        if &header[..8] != b"PAR2\0PKT" || size < 64 {
            break;
        }
        blocks += u32::from(&header[48..64] == b"PAR 2.0\0RecvSlic");
        pos = pos.saturating_add(size);
    }
    Ok(blocks)
}

/// Give par2 files that lost their extension one that says what they are.
/// Returns the new name and kind by the caller's index.
pub fn name_par2_files(dir: &Path, names: &[(usize, String)]) -> Vec<(usize, String, FileKind)> {
    let mut out = Vec::new();
    for (i, name) in names {
        let path = dir.join(name);
        if extension(name) == "par2" || head(&path).is_none_or(|h| !h.starts_with(b"PAR2\0PKT")) {
            continue;
        }
        let blocks = recovery_blocks(&path).unwrap_or(0);
        let new = if blocks > 0 {
            format!("{name}.vol{i}+{blocks}.par2")
        } else {
            format!("{name}.par2")
        };
        if std::fs::rename(&path, dir.join(&new)).is_ok() {
            let kind = FileKind::from_name(&new);
            out.push((*i, new, kind));
        }
    }
    out
}

/// Give an archive that lost its extension one, so it is unpacked. Volumes
/// of one archive can't be told apart this way, so only single ones.
pub fn name_archives(dir: &Path) -> Vec<String> {
    let mut found: Vec<(String, &str)> = Vec::new();
    for name in super::unpack::list_files(dir) {
        if !no_real_extension(&name) {
            continue;
        }
        let Some(h) = head(&dir.join(&name)) else {
            continue;
        };
        let ext = if h.starts_with(b"Rar!\x1a\x07") {
            "rar"
        } else if h.starts_with(b"7z\xbc\xaf\x27\x1c") {
            "7z"
        } else if h.starts_with(b"PK\x03\x04") {
            "zip"
        } else {
            continue;
        };
        found.push((name, ext));
    }
    let rars = found.iter().filter(|(_, e)| *e == "rar").count();
    found.retain(|(_, e)| *e != "rar" || rars == 1);
    found
        .into_iter()
        .filter_map(|(name, ext)| {
            let new = format!("{name}.{ext}");
            std::fs::rename(dir.join(&name), dir.join(&new)).ok()?;
            Some(new)
        })
        .collect()
}

/// Every file under `dir`, with its size.
pub fn all_files(dir: &Path) -> Vec<(PathBuf, u64)> {
    walkdir::WalkDir::new(dir)
        .into_iter()
        .flatten()
        .filter(|e| e.file_type().is_file())
        .map(|e| {
            let size = e.metadata().map(|m| m.len()).unwrap_or(0);
            (e.into_path(), size)
        })
        .collect()
}

/// Whether a file name looks random. The rules are SABnzbd's: a name counts
/// as obfuscated unless it looks like one a person chose.
pub fn is_obfuscated(stem: &str) -> bool {
    let hex = |s: &str| {
        s.chars()
            .all(|c| c.is_ascii_digit() || ('a'..='f').contains(&c))
    };
    if stem.len() == 32 && hex(stem) {
        return true;
    }
    if stem.len() >= 40 && hex(&stem.replace('.', "")) {
        return true;
    }
    if stem.starts_with("abc.xyz") {
        return true;
    }
    let count = |f: fn(&char) -> bool| stem.chars().filter(f).count();
    let upper = count(|c| c.is_uppercase());
    let lower = count(|c| c.is_lowercase());
    let digits = count(|c| c.is_ascii_digit());
    let spaces = count(|c| matches!(c, ' ' | '.' | '_'));
    let chosen = (upper > 1 && lower > 1 && spaces >= 1)
        || spaces >= 3
        || (upper + lower > 3 && digits > 3 && spaces >= 1)
        || (stem.starts_with(char::is_uppercase) && lower > 2 && upper * 4 <= lower);
    !chosen
}

/// The video extension a file without one should have.
fn video_extension(path: &Path) -> Option<&'static str> {
    let h = head(path)?;
    if h.starts_with(&[0x1a, 0x45, 0xdf, 0xa3]) {
        Some("mkv")
    } else if &h[4..8] == b"ftyp" {
        Some("mp4")
    } else if h.starts_with(b"RIFF") && &h[8..12] == b"AVI " {
        Some("avi")
    } else {
        None
    }
}

/// When one file stands out and its name is obfuscated, name it (and the
/// files that share its name, such as subtitles) after the job. Returns the
/// old and new name of the main file.
pub fn deobfuscate(dir: &Path, job: &str) -> Option<(String, String)> {
    let mut files = all_files(dir);
    files.retain(|(p, _)| p.metadata().is_ok());
    files.sort_by_key(|(_, size)| std::cmp::Reverse(*size));
    let (main, size) = files.first()?.clone();
    if files.get(1).is_some_and(|(_, next)| size * 2 < next * 3) {
        return None;
    }
    let name = file_name(&main);
    if KEEP_NAMES.contains(&extension(&name).as_str()) {
        return None;
    }
    let bare = no_real_extension(&name);
    let stem = if bare {
        name.clone()
    } else {
        file_name(&main.with_extension(""))
    };
    if !is_obfuscated(&stem) || stem == job {
        return None;
    }
    let mut renamed = None;
    for (path, _) in &files {
        let old = file_name(path);
        let Some(rest) = old.strip_prefix(&stem) else {
            continue;
        };
        if path.parent() != main.parent() || !(rest.is_empty() || rest.starts_with(['.', '-', '_']))
        {
            continue;
        }
        let mut new = format!("{job}{rest}");
        if *path == main
            && bare
            && let Some(ext) = video_extension(path)
        {
            new = format!("{new}.{ext}");
        }
        let target = path.with_file_name(&new);
        if !target.exists() && std::fs::rename(path, &target).is_ok() && *path == main {
            renamed = Some((old, new));
        }
    }
    renamed
}

/// Whether "sample" is a word of the name.
fn says_sample(name: &str) -> bool {
    name.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .any(|w| w == "sample")
}

/// Delete sample videos, when a larger video that isn't one remains. Returns
/// how many were deleted.
pub fn remove_samples(dir: &Path) -> usize {
    let videos: Vec<(PathBuf, u64, bool)> = all_files(dir)
        .into_iter()
        .filter(|(p, _)| MEDIA.contains(&extension(&file_name(p)).as_str()))
        .map(|(p, size)| {
            let sample = p.strip_prefix(dir).is_ok_and(|rel| {
                rel.components()
                    .any(|c| says_sample(&c.as_os_str().to_string_lossy()))
            });
            (p, size, sample)
        })
        .collect();
    let largest = videos
        .iter()
        .filter(|(_, _, sample)| !sample)
        .map(|(_, size, _)| *size)
        .max()
        .unwrap_or(0);
    let mut removed = 0;
    for (path, size, sample) in videos {
        if sample && size < largest && std::fs::remove_file(&path).is_ok() {
            removed += 1;
            // Its folder too, if that leaves it empty
            if let Some(parent) = path.parent().filter(|p| *p != dir) {
                let _ = std::fs::remove_dir(parent);
            }
        }
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("playarr-clean-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut v: Vec<String> = all_files(dir)
            .into_iter()
            .map(|(p, _)| p.strip_prefix(dir).unwrap().to_string_lossy().into_owned())
            .collect();
        v.sort();
        v
    }

    #[test]
    fn tells_random_names_from_chosen_ones() {
        for random in [
            "b082fa0beaa644d3aa01045d5b8d0b36",
            "abc.xyz.a4c567edbcbf27.BLA",
            "T306077803729504",
            "qwerqwerqwer",
            "0675e29e9abfd2.f7d069dab0b853283cc1b069a25f82.6547",
        ] {
            assert!(is_obfuscated(random), "{random}");
        }
        for chosen in [
            "My Favorite Program S03E04",
            "Great.Movie.2020.1080p",
            "Catullus",
            "this.is.a.download",
        ] {
            assert!(!is_obfuscated(chosen), "{chosen}");
        }
    }

    #[test]
    fn the_main_file_and_its_subtitles_get_the_jobs_name() {
        let d = temp();
        let hash = "b082fa0beaa644d3aa01045d5b8d0b36";
        std::fs::write(d.join(format!("{hash}.mkv")), vec![0; 5000]).unwrap();
        std::fs::write(d.join(format!("{hash}.en.srt")), b"s").unwrap();
        std::fs::write(d.join("info.nfo"), b"n").unwrap();
        assert_eq!(deobfuscate(&d, "Film.2020").unwrap().1, "Film.2020.mkv");
        assert_eq!(names(&d), ["Film.2020.en.srt", "Film.2020.mkv", "info.nfo"]);
        assert_eq!(deobfuscate(&d, "Other"), None, "already has a real name");

        // Nothing stands out among episodes of one size
        let e = temp();
        for n in [
            "b082fa0beaa644d3aa01045d5b8d0b3a",
            "b082fa0beaa644d3aa01045d5b8d0b3b",
        ] {
            std::fs::write(e.join(n), vec![0; 5000]).unwrap();
        }
        assert_eq!(deobfuscate(&e, "Season"), None);

        // Without an extension, the contents tell
        let f = temp();
        let mut mkv = vec![0x1a, 0x45, 0xdf, 0xa3];
        mkv.resize(4000, 0);
        std::fs::write(f.join(hash), mkv).unwrap();
        assert_eq!(deobfuscate(&f, "Film").unwrap().1, "Film.mkv");
        for dir in [d, e, f] {
            std::fs::remove_dir_all(dir).unwrap();
        }
    }

    #[test]
    fn samples_go_only_when_the_real_video_is_there() {
        let d = temp();
        std::fs::create_dir_all(d.join("Sample")).unwrap();
        std::fs::write(d.join("Sample/film-grp.mkv"), vec![0; 10]).unwrap();
        std::fs::write(d.join("film-sample.mkv"), vec![0; 10]).unwrap();
        assert_eq!(remove_samples(&d), 0, "only samples: keep them");
        std::fs::write(d.join("film.mkv"), vec![0; 1000]).unwrap();
        assert_eq!(remove_samples(&d), 2);
        assert_eq!(names(&d), ["film.mkv"]);
        assert!(!d.join("Sample").exists());
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn par2_files_and_archives_are_found_by_their_contents() {
        let d = temp();
        let index = crate::usenet::par2::build::index(&[("a.bin", b"hello")], 4);
        std::fs::write(d.join("aaaa"), &index).unwrap();
        let mut volume = index.clone();
        volume.extend(crate::usenet::par2::build::packet(
            &[1; 16],
            b"PAR 2.0\0RecvSlic",
            &[0; 8],
        ));
        std::fs::write(d.join("bbbb"), volume).unwrap();
        std::fs::write(d.join("cccc"), b"7z\xbc\xaf\x27\x1c0123456789abcdef").unwrap();
        let found = name_par2_files(
            &d,
            &[(0, "aaaa".into()), (1, "bbbb".into()), (2, "cccc".into())],
        );
        assert_eq!(found[0], (0, "aaaa.par2".into(), FileKind::Par2Index));
        assert_eq!(
            found[1],
            (
                1,
                "bbbb.vol1+1.par2".into(),
                FileKind::Par2Volume { blocks: 1 }
            )
        );
        assert_eq!(name_archives(&d), ["cccc.7z"]);
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn unwanted_extensions_match_in_any_form() {
        let list = vec![".EXE".to_string(), "lnk".to_string()];
        assert!(is_unwanted("Movie.mkv.exe", &list));
        assert!(is_unwanted(r"dir\Movie.LNK", &list));
        assert!(!is_unwanted("Movie.mkv", &list));
        assert!(!is_unwanted("exe", &list));
    }
}
