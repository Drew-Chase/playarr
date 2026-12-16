//! Extract archives after download: RAR (multi-volume, including old
//! `.rar`/`.r00` naming), 7z (single or split) and ZIP, then archives found
//! inside them.
//!
//! Extraction runs external programs: `unrar` for RAR when present, else
//! `7z` (7-Zip reads RAR too). UnRAR's source license isn't GPL-compatible,
//! so it is never linked into Playarr.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use super::par2::find_program;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArchiveKind {
    Rar,
    SevenZip,
    Zip,
}

/// The volumes of one archive.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ArchiveSet {
    /// Base name shared by the volumes (lower case), to tell sets apart.
    pub key: String,
    pub kind: ArchiveKind,
    /// The volume to hand to the extractor.
    pub first: String,
    pub volumes: Vec<String>,
}

/// `name.part07.rar` → ("name", 7)
fn rar_part(lower: &str) -> Option<(String, u32)> {
    let stem = lower.strip_suffix(".rar")?;
    let pos = stem.rfind(".part")?;
    let n = stem[pos + 5..].parse().ok()?;
    Some((stem[..pos].to_string(), n))
}

/// `name.r00` … `name.r99`, `name.s00` …: old-style RAR volumes.
fn old_rar_volume(lower: &str) -> Option<String> {
    let (stem, ext) = lower.rsplit_once('.')?;
    let b = ext.as_bytes();
    (b.len() == 3
        && (b[0] == b'r' || b[0] == b's')
        && b[1].is_ascii_digit()
        && b[2].is_ascii_digit())
    .then(|| stem.to_string())
}

/// `name.7z.001` → "name"
fn split_7z(lower: &str) -> Option<String> {
    let (stem, ext) = lower.rsplit_once('.')?;
    (ext.len() == 3 && ext.bytes().all(|b| b.is_ascii_digit())).then_some(())?;
    stem.strip_suffix(".7z").map(str::to_string)
}

/// Group file names into archive sets.
pub fn archive_sets(names: &[String]) -> Vec<ArchiveSet> {
    let mut sets: BTreeMap<(String, u8), ArchiveSet> = BTreeMap::new();
    let mut parts: BTreeMap<String, Vec<(u32, String)>> = BTreeMap::new();
    for name in names {
        let lower = name.to_lowercase();
        if let Some((base, n)) = rar_part(&lower) {
            parts.entry(base).or_default().push((n, name.clone()));
        } else if let Some(base) = lower.strip_suffix(".rar") {
            let set = sets
                .entry((base.to_string(), 0))
                .or_insert_with(|| ArchiveSet {
                    key: base.to_string(),
                    kind: ArchiveKind::Rar,
                    first: name.clone(),
                    volumes: Vec::new(),
                });
            set.first = name.clone();
            set.volumes.push(name.clone());
        } else if let Some(base) = old_rar_volume(&lower) {
            let set = sets.entry((base.clone(), 0)).or_insert_with(|| ArchiveSet {
                key: base,
                kind: ArchiveKind::Rar,
                first: String::new(),
                volumes: Vec::new(),
            });
            set.volumes.push(name.clone());
        } else if let Some(base) = split_7z(&lower) {
            let set = sets.entry((base.clone(), 1)).or_insert_with(|| ArchiveSet {
                key: base,
                kind: ArchiveKind::SevenZip,
                first: String::new(),
                volumes: Vec::new(),
            });
            set.volumes.push(name.clone());
        } else if let Some(base) = lower.strip_suffix(".7z") {
            sets.insert(
                (base.to_string(), 1),
                ArchiveSet {
                    key: base.to_string(),
                    kind: ArchiveKind::SevenZip,
                    first: name.clone(),
                    volumes: vec![name.clone()],
                },
            );
        } else if let Some(base) = lower.strip_suffix(".zip") {
            sets.insert(
                (base.to_string(), 2),
                ArchiveSet {
                    key: base.to_string(),
                    kind: ArchiveKind::Zip,
                    first: name.clone(),
                    volumes: vec![name.clone()],
                },
            );
        }
    }
    for (base, mut vols) in parts {
        vols.sort();
        let first = vols[0].1.clone();
        sets.insert(
            (base.clone(), 0),
            ArchiveSet {
                key: base,
                kind: ArchiveKind::Rar,
                first,
                volumes: vols.into_iter().map(|(_, n)| n).collect(),
            },
        );
    }
    let mut out: Vec<ArchiveSet> = sets.into_values().collect();
    for set in out.iter_mut() {
        set.volumes.sort();
        if set.first.is_empty() {
            set.first = set.volumes[0].clone();
        }
    }
    // An old-style set needs its .rar; split 7z needs .001.
    out.retain(|s| match s.kind {
        ArchiveKind::Rar => s.first.to_lowercase().ends_with(".rar"),
        ArchiveKind::SevenZip => {
            s.first.to_lowercase().ends_with(".7z") || s.first.ends_with(".001")
        }
        ArchiveKind::Zip => true,
    });
    out
}

pub struct Tools {
    pub sevenzip: Option<PathBuf>,
    pub unrar: Option<PathBuf>,
}

impl Tools {
    pub fn find(sevenzip: &str, unrar: &str) -> Self {
        Self {
            sevenzip: find_program(
                sevenzip,
                &["7z", "7zz", "7za"],
                &[
                    r"C:\Program Files\7-Zip",
                    r"C:\Program Files (x86)\7-Zip",
                    "/usr/bin",
                    "/usr/local/bin",
                    "/opt/homebrew/bin",
                ],
            ),
            unrar: find_program(
                unrar,
                &["unrar", "UnRAR"],
                &[
                    r"C:\Program Files\WinRAR",
                    "/usr/bin",
                    "/usr/local/bin",
                    "/opt/homebrew/bin",
                ],
            ),
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum UnpackError {
    NoTool(&'static str),
    WrongPassword,
    Failed(String),
}

impl std::fmt::Display for UnpackError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoTool(t) => write!(
                f,
                "{t} is not installed (set its path in the downloader settings)"
            ),
            Self::WrongPassword => write!(f, "the archive is encrypted and no password worked"),
            Self::Failed(m) => write!(f, "{m}"),
        }
    }
}

/// Extract one archive into `dest`, trying each password in turn ("" means
/// none). Returns the password that worked.
pub async fn extract(
    tools: &Tools,
    set: &ArchiveSet,
    dir: &Path,
    dest: &Path,
    passwords: &[String],
) -> Result<Option<String>, UnpackError> {
    let use_unrar = set.kind == ArchiveKind::Rar && tools.unrar.is_some();
    let program = if use_unrar {
        tools.unrar.clone()
    } else {
        tools.sevenzip.clone()
    }
    .ok_or(UnpackError::NoTool(if set.kind == ArchiveKind::Rar {
        "unrar or 7z"
    } else {
        "7z"
    }))?;
    tokio::fs::create_dir_all(dest)
        .await
        .map_err(|e| UnpackError::Failed(e.to_string()))?;
    let archive = dir.join(&set.first);
    let mut tries: Vec<String> = vec![String::new()];
    for p in passwords {
        if !p.is_empty() && !tries.contains(p) {
            tries.push(p.clone());
        }
    }
    // A known password goes first; an empty try still catches unencrypted archives.
    if let Some(first) = passwords.first().filter(|p| !p.is_empty()) {
        tries.retain(|p| p != first);
        tries.insert(0, first.clone());
    }
    let mut last = UnpackError::WrongPassword;
    for password in tries {
        let mut cmd = tokio::process::Command::new(&program);
        if use_unrar {
            cmd.arg("x").arg("-o+").arg("-y").arg("-idq");
            cmd.arg(if password.is_empty() {
                "-p-".to_string()
            } else {
                format!("-p{password}")
            });
            cmd.arg(&archive)
                .arg(format!("{}{}", dest.display(), std::path::MAIN_SEPARATOR));
        } else {
            // -p with an empty value stops 7z from asking on a terminal.
            cmd.arg("x")
                .arg("-y")
                .arg("-aoa")
                .arg("-bd")
                .arg(format!("-p{password}"));
            cmd.arg(format!("-o{}", dest.display())).arg(&archive);
        }
        let out = cmd
            .current_dir(dir)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .output()
            .await
            .map_err(|e| {
                UnpackError::Failed(format!("could not start {}: {e}", program.display()))
            })?;
        if out.status.success() {
            return Ok((!password.is_empty()).then_some(password));
        }
        let text = format!(
            "{}\n{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
        if wrong_password(out.status.code(), &text) {
            last = UnpackError::WrongPassword;
            continue;
        }
        let line = text
            .lines()
            .map(str::trim)
            .rfind(|l| l.to_lowercase().contains("error") || l.to_lowercase().contains("crc"))
            .or_else(|| text.lines().map(str::trim).rfind(|l| !l.is_empty()))
            .unwrap_or("extraction failed")
            .to_string();
        return Err(UnpackError::Failed(line));
    }
    Err(last)
}

/// Whether an extractor gave up because of the password. unrar exits 11 for
/// a wrong one; 7z says so in its output.
fn wrong_password(code: Option<i32>, text: &str) -> bool {
    let lower = text.to_lowercase();
    code == Some(11)
        || lower.contains("wrong password")
        || lower.contains("incorrect password")
        || lower.contains("password is incorrect")
        || lower.contains("enter password")
        || (lower.contains("encrypted") && lower.contains("cannot open"))
}

/// What the first volume of an archive says about the rest.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Contents {
    pub names: Vec<String>,
    /// Encrypted, and none of the known passwords can open it.
    pub locked: bool,
}

/// List an archive from its first volume, while the others may be missing.
/// `None` when nothing can be said yet (a split 7z keeps its list at the end).
pub async fn inspect(
    tools: &Tools,
    set: &ArchiveSet,
    dir: &Path,
    passwords: &[String],
) -> Option<Contents> {
    let use_unrar = set.kind == ArchiveKind::Rar && tools.unrar.is_some();
    let program = if use_unrar {
        tools.unrar.as_ref()?
    } else {
        tools.sevenzip.as_ref()?
    };
    let mut locked = false;
    for password in std::iter::once("").chain(passwords.iter().map(String::as_str)) {
        let mut cmd = tokio::process::Command::new(program);
        if use_unrar {
            cmd.arg("lt").arg(if password.is_empty() {
                "-p-".to_string()
            } else {
                format!("-p{password}")
            });
        } else {
            cmd.arg("l").arg("-slt").arg(format!("-p{password}"));
        }
        let out = cmd
            .arg(dir.join(&set.first))
            .current_dir(dir)
            .stdin(Stdio::null())
            .stderr(Stdio::piped())
            .kill_on_drop(true)
            .output()
            .await
            .ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        let (names, encrypted) = parse_listing(&text, use_unrar);
        if !names.is_empty() {
            return Some(Contents {
                names,
                // With a password at hand, only extracting tells if it's right
                locked: encrypted && passwords.is_empty(),
            });
        }
        let all = format!("{text}\n{}", String::from_utf8_lossy(&out.stderr));
        if !wrong_password(out.status.code(), &all) {
            return None;
        }
        locked = true;
    }
    locked.then(|| Contents {
        names: Vec::new(),
        locked: true,
    })
}

/// File names in a technical listing (`unrar lt`, `7z l -slt`), and whether
/// any file is encrypted.
fn parse_listing(text: &str, unrar: bool) -> (Vec<String>, bool) {
    // 7z describes the archive itself first, above a line of dashes
    let text = if unrar {
        text
    } else {
        text.split_once("----------").map_or("", |t| t.1)
    };
    let mut names = Vec::new();
    let mut encrypted = false;
    for line in text.lines() {
        let Some((key, value)) = line.split_once(if unrar { ": " } else { " = " }) else {
            continue;
        };
        match key.trim() {
            "Name" if unrar => names.push(value.trim().to_string()),
            "Path" if !unrar => names.push(value.trim().to_string()),
            "Flags" if unrar => encrypted |= value.contains("encrypted"),
            "Encrypted" if !unrar => encrypted |= value.trim() == "+",
            _ => {}
        }
    }
    (names, encrypted)
}

/// Move everything in `from` up into `to`, replacing files of the same name,
/// then remove `from`.
pub fn move_contents(from: &Path, to: &Path) -> std::io::Result<()> {
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() && target.is_dir() {
            move_contents(&entry.path(), &target)?;
            continue;
        }
        if target.is_file() {
            std::fs::remove_file(&target)?;
        }
        std::fs::rename(entry.path(), &target)?;
    }
    std::fs::remove_dir_all(from)
}

/// File names directly in `dir`.
pub fn list_files(dir: &Path) -> Vec<String> {
    std::fs::read_dir(dir)
        .map(|it| {
            it.flatten()
                .filter(|e| e.file_type().is_ok_and(|t| t.is_file()))
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default()
}

/// Folder an archive set extracts into before its files move up.
pub fn staging_dir(dir: &Path, set: &ArchiveSet) -> PathBuf {
    dir.join(format!(
        "_UNPACK_{}",
        super::nzb::sanitize_file_name(&set.key)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn groups_volumes_into_sets() {
        let sets = archive_sets(&names(&[
            "Show.part10.rar",
            "Show.part02.rar",
            "Show.part01.rar",
            "old.r01",
            "old.rar",
            "old.r00",
            "pack.7z.002",
            "pack.7z.001",
            "extras.zip",
            "single.7z",
            "orphan.r00",
            "movie.mkv",
            "movie.par2",
        ]));
        let find = |k: &str| sets.iter().find(|s| s.key == k).unwrap();
        assert_eq!(find("show").first, "Show.part01.rar");
        assert_eq!(find("show").volumes.len(), 3);
        assert_eq!(find("old").first, "old.rar");
        assert_eq!(
            find("old").volumes,
            names(&["old.r00", "old.r01", "old.rar"])
        );
        assert_eq!(find("pack").first, "pack.7z.001");
        assert_eq!(find("extras").kind, ArchiveKind::Zip);
        assert_eq!(find("single").kind, ArchiveKind::SevenZip);
        assert!(
            sets.iter().all(|s| s.key != "orphan"),
            "no .rar: not extractable"
        );
        assert_eq!(sets.len(), 5);
    }

    fn temp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("playarr-unpack-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[actix_web::test]
    async fn extracts_split_encrypted_7z_with_the_right_password() {
        let tools = Tools::find("", "");
        let Some(sz) = tools.sevenzip.clone() else {
            eprintln!("7z not installed; skipping");
            return;
        };
        let dir = temp();
        // Incompressible, so it really spans several volumes.
        let mut x = 0x2545_f491_4f6c_dd1du64;
        let payload: Vec<u8> = (0..200_000)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 7;
                x ^= x << 17;
                x as u8
            })
            .collect();
        std::fs::write(dir.join("video.mkv"), &payload).unwrap();
        let ok = std::process::Command::new(&sz)
            .args([
                "a",
                "-t7z",
                "-psecret",
                "-mhe=on",
                "-v60k",
                "pack.7z",
                "video.mkv",
            ])
            .current_dir(&dir)
            .stdout(Stdio::null())
            .status()
            .unwrap()
            .success();
        assert!(ok);
        std::fs::remove_file(dir.join("video.mkv")).unwrap();
        let sets = archive_sets(&list_files(&dir));
        assert_eq!(sets.len(), 1);
        assert!(sets[0].volumes.len() > 1);
        let dest = staging_dir(&dir, &sets[0]);

        let none = extract(&tools, &sets[0], &dir, &dest, &[]).await;
        assert_eq!(none, Err(UnpackError::WrongPassword));
        let pw = extract(
            &tools,
            &sets[0],
            &dir,
            &dest,
            &["wrong".into(), "secret".into()],
        )
        .await
        .unwrap();
        assert_eq!(pw.as_deref(), Some("secret"));
        move_contents(&dest, &dir).unwrap();
        assert_eq!(std::fs::read(dir.join("video.mkv")).unwrap(), payload);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
