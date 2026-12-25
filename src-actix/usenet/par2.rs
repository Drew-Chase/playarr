//! par2: verify downloads against the checksums in the par2 index, fetch
//! only as many recovery volumes as a repair needs, and repair with the
//! `par2` program (par2cmdline or par2cmdline-turbo).
//!
//! Parsing and verifying are native: the Main, FileDesc and IFSC packets give
//! each file's MD5, the MD5 of its first 16 KiB (which finds renamed files)
//! and per-block checksums (which count damaged blocks). Repairing runs the
//! external program as a child process.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::Stdio;

use md5::{Digest, Md5};
use serde::Serialize;
use tokio::io::AsyncReadExt;

const MAGIC: &[u8; 8] = b"PAR2\0PKT";
const TYPE_MAIN: &[u8; 16] = b"PAR 2.0\0Main\0\0\0\0";
const TYPE_FILE_DESC: &[u8; 16] = b"PAR 2.0\0FileDesc";
const TYPE_IFSC: &[u8; 16] = b"PAR 2.0\0IFSC\0\0\0\0";

type Id = [u8; 16];

/// Blocks larger than this aren't checked one by one: no real set has them,
/// and the size comes from the download.
const MAX_SLICE: u64 = 1 << 30;

#[derive(Debug, Clone)]
pub struct FileDesc {
    pub id: Id,
    pub md5: Id,
    pub md5_16k: Id,
    pub length: u64,
    pub name: String,
}

/// What a par2 index says about a set of files.
#[derive(Debug, Clone, Default)]
pub struct Par2Set {
    pub slice_size: u64,
    /// Files covered by recovery data, in the Main packet's order.
    pub recovery_ids: Vec<Id>,
    pub files: HashMap<Id, FileDesc>,
    /// Per file: each block's MD5 and CRC32.
    pub checksums: HashMap<Id, Vec<(Id, u32)>>,
}

impl Par2Set {
    /// Total blocks in the set.
    pub fn block_count(&self) -> u64 {
        if self.slice_size == 0 {
            return 0;
        }
        self.recovery_ids
            .iter()
            .filter_map(|id| self.files.get(id))
            .map(|f| f.length.div_ceil(self.slice_size))
            .sum()
    }
}

/// Read the packets of one par2 file. Damaged packets are skipped (their
/// MD5 doesn't match), as par2 clients do.
pub fn parse(path: &Path) -> std::io::Result<Par2Set> {
    let mut data = Vec::new();
    File::open(path)?.read_to_end(&mut data)?;
    Ok(parse_bytes(&data))
}

pub fn parse_bytes(data: &[u8]) -> Par2Set {
    let mut set = Par2Set::default();
    let mut pos = 0usize;
    while pos + 64 <= data.len() {
        if &data[pos..pos + 8] != MAGIC {
            // Resynchronise on the next magic.
            match data[pos + 1..].windows(8).position(|w| w == MAGIC) {
                Some(i) => {
                    pos += 1 + i;
                    continue;
                }
                None => break,
            }
        }
        let len =
            u64::from_le_bytes(data[pos + 8..pos + 16].try_into().unwrap_or_default()) as usize;
        if len < 64 || !len.is_multiple_of(4) || len > data.len() - pos {
            pos += 8;
            continue;
        }
        let packet = &data[pos..pos + len];
        let hash: Id = packet[16..32].try_into().unwrap_or_default();
        if Md5::digest(&packet[32..]).as_slice() != hash {
            pos += 8;
            continue;
        }
        let kind = &packet[48..64];
        let body = &packet[64..];
        if kind == TYPE_MAIN && body.len() >= 12 {
            set.slice_size = u64::from_le_bytes(body[0..8].try_into().unwrap_or_default());
            let count = u32::from_le_bytes(body[8..12].try_into().unwrap_or_default()) as usize;
            set.recovery_ids = body[12..]
                .as_chunks::<16>()
                .0
                .iter()
                .take(count)
                .copied()
                .collect();
        } else if kind == TYPE_FILE_DESC && body.len() >= 56 {
            let id: Id = body[0..16].try_into().unwrap_or_default();
            let name_bytes = &body[56..];
            let end = name_bytes
                .iter()
                .position(|b| *b == 0)
                .unwrap_or(name_bytes.len());
            set.files.insert(
                id,
                FileDesc {
                    id,
                    md5: body[16..32].try_into().unwrap_or_default(),
                    md5_16k: body[32..48].try_into().unwrap_or_default(),
                    length: u64::from_le_bytes(body[48..56].try_into().unwrap_or_default()),
                    name: String::from_utf8_lossy(&name_bytes[..end]).into_owned(),
                },
            );
        } else if kind == TYPE_IFSC && body.len() >= 16 {
            let id: Id = body[0..16].try_into().unwrap_or_default();
            let sums = body[16..]
                .as_chunks::<20>()
                .0
                .iter()
                .map(|c| {
                    (
                        c[0..16].try_into().unwrap_or_default(),
                        u32::from_le_bytes(c[16..20].try_into().unwrap_or_default()),
                    )
                })
                .collect();
            set.checksums.insert(id, sums);
        }
        pos += len;
    }
    set
}

/// MD5 of the first 16 KiB and of the whole file.
fn file_hashes(path: &Path) -> std::io::Result<(Id, Id, u64)> {
    let mut reader = BufReader::with_capacity(1 << 20, File::open(path)?);
    let mut whole = Md5::new();
    let mut first = Md5::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut total = 0u64;
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        if total < 16384 {
            let take = (16384 - total as usize).min(n);
            first.update(&buf[..take]);
        }
        whole.update(&buf[..n]);
        total += n as u64;
    }
    Ok((first.finalize().into(), whole.finalize().into(), total))
}

fn md5_16k(path: &Path) -> Option<Id> {
    let mut buf = vec![0u8; 16384];
    let mut f = File::open(path).ok()?;
    let mut n = 0;
    while n < buf.len() {
        match f.read(&mut buf[n..]) {
            Ok(0) => break,
            Ok(k) => n += k,
            Err(_) => return None,
        }
    }
    Some(Md5::digest(&buf[..n]).into())
}

/// Damaged or missing blocks of one file, by its block checksums. Files
/// without checksums count every block.
fn damaged_blocks(path: &Path, desc: &FileDesc, set: &Par2Set) -> u64 {
    let blocks = desc.length.div_ceil(set.slice_size.max(1));
    let Some(sums) = set.checksums.get(&desc.id) else {
        return blocks;
    };
    if set.slice_size > MAX_SLICE {
        return blocks;
    }
    let Ok(mut f) = File::open(path) else {
        return blocks;
    };
    let mut buf = vec![0u8; set.slice_size.min(1 << 20) as usize];
    let mut damaged = 0;
    for (md5, _) in sums.iter().take(blocks as usize) {
        let mut hash = Md5::new();
        let mut left = set.slice_size as usize;
        while left > 0 {
            let want = left.min(buf.len());
            match f.read(&mut buf[..want]) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    hash.update(&buf[..n]);
                    left -= n;
                }
            }
        }
        // The last block is checked padded with zeros.
        if left > 0 {
            buf.fill(0);
            while left > 0 {
                let n = left.min(buf.len());
                hash.update(&buf[..n]);
                left -= n;
            }
        }
        if hash.finalize().as_slice() != md5 {
            damaged += 1;
        }
    }
    damaged
}

/// Result of verifying one par2 set.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Verification {
    pub files: usize,
    pub ok: usize,
    /// Files renamed back to their par2 name (they were found by content).
    pub renamed: Vec<String>,
    pub damaged_files: Vec<String>,
    pub missing_files: Vec<String>,
    pub damaged_blocks: u64,
}

impl Verification {
    pub fn all_ok(&self) -> bool {
        self.damaged_files.is_empty() && self.missing_files.is_empty()
    }
}

/// Check every file the set describes, in `dir`. Files with the wrong name
/// but the right first 16 KiB are renamed back first.
pub fn verify(set: &Par2Set, dir: &Path) -> Verification {
    let mut v = Verification {
        files: set.files.len(),
        ..Default::default()
    };
    // Files in the folder that no par2 entry claims by name: candidates for
    // renamed data files.
    let names: std::collections::HashSet<String> =
        set.files.values().map(|f| f.name.to_lowercase()).collect();
    let mut strays: Vec<PathBuf> = std::fs::read_dir(dir)
        .map(|it| {
            it.flatten()
                .map(|e| e.path())
                .filter(|p| p.is_file())
                .filter(|p| {
                    let n = p
                        .file_name()
                        .map(|n| n.to_string_lossy().to_lowercase())
                        .unwrap_or_default();
                    !names.contains(&n) && !n.ends_with(".par2")
                })
                .collect()
        })
        .unwrap_or_default();

    let mut descs: Vec<&FileDesc> = set.files.values().collect();
    descs.sort_by(|a, b| a.name.cmp(&b.name));
    for desc in descs {
        let target = dir.join(super::nzb::sanitize_file_name(&desc.name));
        let mut hashes = file_hashes(&target).ok();
        if hashes.as_ref().is_none_or(|(_, md5, _)| *md5 != desc.md5) {
            // Look for the same content under another name.
            if let Some(i) = strays.iter().position(|p| md5_16k(p) == Some(desc.md5_16k)) {
                let found = strays.remove(i);
                let _ = std::fs::remove_file(&target).ok();
                if std::fs::rename(&found, &target).is_ok() {
                    v.renamed.push(desc.name.clone());
                    hashes = file_hashes(&target).ok();
                }
            }
        }
        match hashes {
            Some((_, md5, len)) if md5 == desc.md5 && len == desc.length => v.ok += 1,
            Some(_) => {
                v.damaged_files.push(desc.name.clone());
                if set.recovery_ids.contains(&desc.id) {
                    v.damaged_blocks = v
                        .damaged_blocks
                        .saturating_add(damaged_blocks(&target, desc, set));
                }
            }
            None => {
                v.missing_files.push(desc.name.clone());
                if set.recovery_ids.contains(&desc.id) {
                    v.damaged_blocks = v
                        .damaged_blocks
                        .saturating_add(desc.length.div_ceil(set.slice_size.max(1)));
                }
            }
        }
    }
    v
}

/// Choose recovery volumes adding up to at least `needed` blocks, wasting as
/// few as possible: the largest volumes that still fit, then the smallest
/// one that covers what is left. `volumes` are (index, blocks). Returns
/// `None` when they can't cover it.
pub fn choose_volumes(volumes: &[(usize, u32)], needed: u64) -> Option<Vec<usize>> {
    let total: u64 = volumes.iter().map(|(_, b)| *b as u64).sum();
    if total < needed {
        return None;
    }
    let mut sorted = volumes.to_vec();
    sorted.sort_by_key(|(_, b)| std::cmp::Reverse(*b));
    let mut chosen = Vec::new();
    let mut remaining = needed;
    let mut left: Vec<(usize, u32)> = Vec::new();
    for (i, b) in sorted {
        if remaining > 0 && b as u64 <= remaining {
            chosen.push(i);
            remaining -= b as u64;
        } else {
            left.push((i, b));
        }
    }
    if remaining > 0 {
        let (i, _) = left
            .iter()
            .filter(|(_, b)| *b as u64 >= remaining)
            .min_by_key(|(_, b)| *b)?;
        chosen.push(*i);
    }
    Some(chosen)
}

/// What the job detail shows while par2 runs.
#[derive(Debug, Clone, Default, Serialize)]
pub struct Par2Status {
    pub stage: String,
    pub progress: f32,
    pub damaged_blocks: u64,
    pub recovery_blocks: u64,
    pub message: String,
}

/// Find a program: the configured path, else on PATH, else in the usual
/// install folders.
pub fn find_program(configured: &str, names: &[&str], extra_dirs: &[&str]) -> Option<PathBuf> {
    if !configured.trim().is_empty() {
        let p = PathBuf::from(configured.trim());
        return p.is_file().then_some(p);
    }
    let exe = if cfg!(windows) { ".exe" } else { "" };
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    dirs.extend(extra_dirs.iter().map(PathBuf::from));
    for dir in dirs {
        for name in names {
            let candidate = dir.join(format!("{name}{exe}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

pub fn par2_program(configured: &str) -> Option<PathBuf> {
    find_program(
        configured,
        &["par2", "par2j64", "par2j"],
        &["/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"],
    )
}

/// Run `par2 r` on the set's index. Reports progress (0-100) as par2 prints
/// it. Returns par2's last output line on failure.
pub async fn repair(
    program: &Path,
    index: &Path,
    dir: &Path,
    mut progress: impl FnMut(f32),
) -> Result<(), String> {
    let mut child = tokio::process::Command::new(program)
        .arg("r")
        .arg("-q")
        .arg(index)
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| format!("could not start par2: {e}"))?;
    let mut stdout = child.stdout.take().ok_or("no output from par2")?;
    let mut buf = [0u8; 4096];
    let mut line = String::new();
    let mut last = String::new();
    loop {
        let n = stdout.read(&mut buf).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        for ch in String::from_utf8_lossy(&buf[..n]).chars() {
            if ch == '\r' || ch == '\n' {
                let l = line.trim();
                if let Some(pct) = l
                    .strip_prefix("Repairing:")
                    .or_else(|| l.strip_prefix("Processing:"))
                {
                    if let Ok(p) = pct.trim().trim_end_matches('%').parse::<f32>() {
                        progress(p);
                    }
                } else if !l.is_empty() {
                    last = l.to_string();
                }
                line.clear();
            } else {
                line.push(ch);
            }
        }
    }
    let status = child.wait().await.map_err(|e| e.to_string())?;
    if status.success() {
        Ok(())
    } else {
        let mut err = String::new();
        if let Some(mut e) = child.stderr.take() {
            let _ = e.read_to_string(&mut err).await;
        }
        let msg = err
            .lines()
            .last()
            .map(str::to_string)
            .filter(|l| !l.is_empty())
            .unwrap_or(last);
        Err(if msg.is_empty() {
            format!("par2 exited with {status}")
        } else {
            msg
        })
    }
}

#[cfg(test)]
pub mod build {
    //! Write par2 index packets, for tests.
    use super::*;

    pub fn packet(set_id: &Id, kind: &[u8; 16], body: &[u8]) -> Vec<u8> {
        let mut rest = Vec::new();
        rest.extend_from_slice(set_id);
        rest.extend_from_slice(kind);
        rest.extend_from_slice(body);
        let mut p = Vec::new();
        p.extend_from_slice(MAGIC);
        p.extend_from_slice(&((rest.len() + 32) as u64).to_le_bytes());
        p.extend_from_slice(&Md5::digest(&rest));
        p.extend_from_slice(&rest);
        p
    }

    /// A par2 index for `files` (name, contents) with `slice` byte blocks.
    pub fn index(files: &[(&str, &[u8])], slice: u64) -> Vec<u8> {
        let set_id = [7u8; 16];
        let mut out = Vec::new();
        let mut ids = Vec::new();
        for (name, data) in files {
            let md5_16k: Id = Md5::digest(&data[..data.len().min(16384)]).into();
            let mut id_src = Vec::new();
            id_src.extend_from_slice(&md5_16k);
            id_src.extend_from_slice(&(data.len() as u64).to_le_bytes());
            id_src.extend_from_slice(name.as_bytes());
            let id: Id = Md5::digest(&id_src).into();
            ids.push(id);
            let mut body = Vec::new();
            body.extend_from_slice(&id);
            body.extend_from_slice(&Md5::digest(data));
            body.extend_from_slice(&md5_16k);
            body.extend_from_slice(&(data.len() as u64).to_le_bytes());
            body.extend_from_slice(name.as_bytes());
            while !body.len().is_multiple_of(4) {
                body.push(0);
            }
            out.extend(packet(&set_id, TYPE_FILE_DESC, &body));
            let mut ifsc = id.to_vec();
            for chunk in data.chunks(slice as usize) {
                let mut block = chunk.to_vec();
                block.resize(slice as usize, 0);
                ifsc.extend_from_slice(&Md5::digest(&block));
                ifsc.extend_from_slice(&crc32fast::hash(&block).to_le_bytes());
            }
            out.extend(packet(&set_id, TYPE_IFSC, &ifsc));
        }
        let mut main = slice.to_le_bytes().to_vec();
        main.extend_from_slice(&(ids.len() as u32).to_le_bytes());
        for id in &ids {
            main.extend_from_slice(id);
        }
        out.extend(packet(&set_id, TYPE_MAIN, &main));
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("playarr-par2-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn parses_index_and_verifies_renames_and_damage() {
        let a: Vec<u8> = (0..20_000u32).map(|i| (i % 253) as u8).collect();
        let b: Vec<u8> = (0..5_000u32).map(|i| (i % 7) as u8).collect();
        let idx = build::index(&[("a.bin", &a), ("b.bin", &b)], 4096);
        // A corrupt packet in front must be skipped.
        let mut data =
            b"PAR2\0PKT\x40\0\0\0\0\0\0\0garbage-garbage-garbage-garbage-garbage-garbage".to_vec();
        data.extend_from_slice(&idx);
        let set = parse_bytes(&data);
        assert_eq!(set.slice_size, 4096);
        assert_eq!(set.files.len(), 2);
        assert_eq!(set.block_count(), 5 + 2);

        let dir = temp();
        std::fs::write(dir.join("a.bin"), &a).unwrap();
        // b.bin arrived under an obfuscated name.
        std::fs::write(dir.join("x7f3k2"), &b).unwrap();
        let v = verify(&set, &dir);
        assert!(v.all_ok(), "{v:?}");
        assert_eq!(v.renamed, vec!["b.bin".to_string()]);
        assert!(dir.join("b.bin").exists());

        // Damage two blocks of a.bin and drop b.bin.
        let mut bad = a.clone();
        bad[10] ^= 1;
        bad[9000] ^= 1;
        std::fs::write(dir.join("a.bin"), &bad).unwrap();
        std::fs::remove_file(dir.join("b.bin")).unwrap();
        let v = verify(&set, &dir);
        assert_eq!(v.damaged_files, vec!["a.bin".to_string()]);
        assert_eq!(v.missing_files, vec!["b.bin".to_string()]);
        assert_eq!(v.damaged_blocks, 2 + 2);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn an_absurd_block_size_is_not_allocated() {
        let dir = temp();
        std::fs::write(dir.join("a.bin"), b"damaged").unwrap();
        let mut set = parse_bytes(&build::index(&[("a.bin", b"original")], 4));
        set.slice_size = u64::MAX - 3;
        assert_eq!(verify(&set, &dir).damaged_blocks, 1);
        // A packet claiming to be almost as long as the address space
        let mut data = MAGIC.to_vec();
        data.extend_from_slice(&(u64::MAX - 3).to_le_bytes());
        data.resize(200, 0);
        assert!(parse_bytes(&data).files.is_empty());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn chooses_few_recovery_blocks() {
        let vols = [(0, 1), (1, 2), (2, 4), (3, 8), (4, 16)];
        let pick = |n| {
            let mut c = choose_volumes(&vols, n).unwrap();
            c.sort();
            c
        };
        assert_eq!(pick(1), vec![0]);
        assert_eq!(pick(3), vec![0, 1]);
        assert_eq!(pick(5), vec![0, 2]);
        assert_eq!(pick(9), vec![0, 3]);
        assert!(choose_volumes(&vols, 32).is_none());
        assert_eq!(choose_volumes(&[(0, 10)], 3), Some(vec![0]));
    }

    #[actix_web::test]
    async fn repairs_with_par2_when_installed() {
        let Some(program) = par2_program("") else {
            eprintln!("par2 not installed; skipping");
            return;
        };
        let dir = temp();
        let data: Vec<u8> = (0..50_000u32).map(|i| (i * 13 % 256) as u8).collect();
        std::fs::write(dir.join("f.bin"), &data).unwrap();
        let ok = std::process::Command::new(&program)
            .args(["c", "-q", "-r10", "-n1", "f.par2", "f.bin"])
            .current_dir(&dir)
            .status()
            .unwrap()
            .success();
        assert!(ok);
        let mut bad = data.clone();
        bad[100] ^= 0xff;
        std::fs::write(dir.join("f.bin"), &bad).unwrap();
        repair(&program, &dir.join("f.par2"), &dir, |_| {})
            .await
            .unwrap();
        assert_eq!(std::fs::read(dir.join("f.bin")).unwrap(), data);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
