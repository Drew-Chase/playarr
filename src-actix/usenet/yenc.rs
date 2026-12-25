//! yEnc decoding (yEnc 1.3, single- and multi-part) with CRC32 checks.
//!
//! The decoder handles eight bytes at a time (SWAR: SIMD within a u64) when
//! a run holds no escape or line break, which is most of every line, and
//! falls back to one byte at a time around them. Runs on the blocking pool:
//! callers use `tokio::task::spawn_blocking`.

/// A decoded article.
#[derive(Debug)]
pub struct Decoded {
    pub data: Vec<u8>,
    /// File name from the `=ybegin` line (read by tests; kept for diagnostics).
    #[cfg_attr(not(test), allow(dead_code))]
    pub name: Option<String>,
    /// Size of the whole file.
    #[cfg_attr(not(test), allow(dead_code))]
    pub file_size: Option<u64>,
    /// Offset of this part in the file (0 for a single-part post).
    pub offset: u64,
    /// The part's CRC32 matched (or the post carried none to check).
    pub crc_ok: bool,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum YencError {
    #[error("no =ybegin line")]
    NoHeader,
    #[error("no =yend line")]
    NoTrailer,
    #[error("the part starts past the end of its file")]
    BadOffset,
}

fn field<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    // `name=` runs to the end of the line and may contain spaces.
    if key == "name" {
        return line.find(" name=").map(|i| line[i + 6..].trim_end());
    }
    line.split_ascii_whitespace().find_map(|tok| {
        tok.strip_prefix(key)
            .and_then(|rest| rest.strip_prefix('='))
    })
}

/// Decode an article body (dot-unstuffed, line endings kept).
pub fn decode(body: &[u8]) -> Result<Decoded, YencError> {
    let mut pos = 0;
    let mut header: Option<String> = None;
    // Find =ybegin, skipping any text before it.
    while pos < body.len() {
        let end = memchr(b'\n', &body[pos..]).map_or(body.len(), |i| pos + i + 1);
        let line = &body[pos..end];
        pos = end;
        if line.starts_with(b"=ybegin ") {
            header = Some(String::from_utf8_lossy(line).trim_end().to_string());
            break;
        }
    }
    let header = header.ok_or(YencError::NoHeader)?;
    let name = field(&header, "name")
        .map(str::to_string)
        .filter(|n| !n.is_empty());
    let file_size: Option<u64> = field(&header, "size").and_then(|v| v.parse().ok());
    let multipart = field(&header, "part").is_some();

    let mut offset = 0u64;
    if multipart && body[pos..].starts_with(b"=ypart ") {
        let end = memchr(b'\n', &body[pos..]).map_or(body.len(), |i| pos + i + 1);
        let line = String::from_utf8_lossy(&body[pos..end]).into_owned();
        pos = end;
        let begin: Option<u64> = field(&line, "begin").and_then(|v| v.parse().ok());
        if let Some(b) = begin {
            offset = b.saturating_sub(1);
        }
    }
    if file_size.is_some_and(|size| offset > size) {
        return Err(YencError::BadOffset);
    }

    // Data runs up to the =yend line.
    let trailer_at = find_trailer(&body[pos..]).map(|i| pos + i);
    let data_end = trailer_at.unwrap_or(body.len());
    // Decoding never makes it longer; the sizes the article claims could be anything.
    let mut data = Vec::with_capacity(data_end - pos);
    decode_into(&body[pos..data_end], &mut data);

    let Some(t) = trailer_at else {
        return Err(YencError::NoTrailer);
    };
    let trailer_end = memchr(b'\n', &body[t..]).map_or(body.len(), |i| t + i);
    let trailer = String::from_utf8_lossy(&body[t..trailer_end]).into_owned();
    let expected = if multipart {
        field(&trailer, "pcrc32")
    } else {
        field(&trailer, "crc32").or_else(|| field(&trailer, "pcrc32"))
    }
    .and_then(|v| u32::from_str_radix(v.trim(), 16).ok());
    let size_ok = field(&trailer, "size")
        .and_then(|v| v.parse::<usize>().ok())
        .is_none_or(|s| s == data.len());
    let crc_ok = size_ok && expected.is_none_or(|crc| crc == crc32fast::hash(&data));
    Ok(Decoded {
        data,
        name,
        file_size,
        offset,
        crc_ok,
    })
}

fn memchr(needle: u8, hay: &[u8]) -> Option<usize> {
    hay.iter().position(|b| *b == needle)
}

/// Start of the `=yend` line: at the start of the data or after a newline.
fn find_trailer(data: &[u8]) -> Option<usize> {
    if data.starts_with(b"=yend") {
        return Some(0);
    }
    let mut from = 0;
    while let Some(i) = memchr(b'\n', &data[from..]) {
        let at = from + i + 1;
        if data[at..].starts_with(b"=yend") {
            return Some(at);
        }
        from = at;
    }
    None
}

const LO: u64 = 0x0101_0101_0101_0101;
const HI: u64 = 0x8080_8080_8080_8080;

/// Whether any byte of `x` equals `b`.
#[inline]
fn has_byte(x: u64, b: u8) -> bool {
    let v = x ^ (LO * b as u64);
    (v.wrapping_sub(LO) & !v & HI) != 0
}

/// Subtract 42 from every byte, without borrows between bytes.
#[inline]
fn sub42(x: u64) -> u64 {
    // Adding 214 is subtracting 42 mod 256.
    const ADD: u64 = 0xD6D6_D6D6_D6D6_D6D6;
    ((x & !HI).wrapping_add(ADD & !HI)) ^ ((x ^ ADD) & HI)
}

/// Decode yEnc data lines into `out`.
pub fn decode_into(src: &[u8], out: &mut Vec<u8>) {
    let mut i = 0;
    let n = src.len();
    while i < n {
        // Fast path: eight plain bytes at once.
        if i + 8 <= n {
            let x = u64::from_le_bytes(src[i..i + 8].try_into().unwrap_or_default());
            if !has_byte(x, b'=') && !has_byte(x, b'\r') && !has_byte(x, b'\n') {
                out.extend_from_slice(&sub42(x).to_le_bytes());
                i += 8;
                continue;
            }
        }
        match src[i] {
            b'\r' | b'\n' => i += 1,
            b'=' => {
                if let Some(&next) = src.get(i + 1) {
                    out.push(next.wrapping_sub(64).wrapping_sub(42));
                }
                i += 2;
            }
            b => {
                out.push(b.wrapping_sub(42));
                i += 1;
            }
        }
    }
}

/// Encode `data` as one yEnc part (for tests).
#[cfg(test)]
pub fn encode_part(data: &[u8], name: &str, file_size: u64, part: Option<(u32, u64)>) -> Vec<u8> {
    let mut out = Vec::new();
    match part {
        Some((number, begin)) => {
            out.extend_from_slice(
                format!("=ybegin part={number} line=128 size={file_size} name={name}\r\n")
                    .as_bytes(),
            );
            out.extend_from_slice(
                format!(
                    "=ypart begin={} end={}\r\n",
                    begin + 1,
                    begin + data.len() as u64
                )
                .as_bytes(),
            );
        }
        None => out.extend_from_slice(
            format!("=ybegin line=128 size={file_size} name={name}\r\n").as_bytes(),
        ),
    }
    let mut col = 0;
    for &b in data {
        let e = b.wrapping_add(42);
        if matches!(e, 0 | b'\n' | b'\r' | b'=') || (col == 0 && e == b'.') {
            out.push(b'=');
            out.push(e.wrapping_add(64));
            col += 2;
        } else {
            out.push(e);
            col += 1;
        }
        if col >= 128 {
            out.extend_from_slice(b"\r\n");
            col = 0;
        }
    }
    if col > 0 {
        out.extend_from_slice(b"\r\n");
    }
    let crc = crc32fast::hash(data);
    match part {
        Some((number, _)) => out.extend_from_slice(
            format!(
                "=yend size={} part={number} pcrc32={crc:08x}\r\n",
                data.len()
            )
            .as_bytes(),
        ),
        None => out
            .extend_from_slice(format!("=yend size={} crc32={crc:08x}\r\n", data.len()).as_bytes()),
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scalar(src: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        let mut i = 0;
        while i < src.len() {
            match src[i] {
                b'\r' | b'\n' => i += 1,
                b'=' => {
                    if let Some(&n) = src.get(i + 1) {
                        out.push(n.wrapping_sub(106));
                    }
                    i += 2;
                }
                b => {
                    out.push(b.wrapping_sub(42));
                    i += 1;
                }
            }
        }
        out
    }

    #[test]
    fn swar_matches_scalar_for_every_byte() {
        let data: Vec<u8> = (0..=255u8).cycle().take(5000).collect();
        let encoded = encode_part(&data, "x", data.len() as u64, None);
        let mut fast = Vec::new();
        decode_into(&encoded, &mut fast);
        assert_eq!(fast, scalar(&encoded));
        for b in 0..=255u8 {
            let x = u64::from_le_bytes([b; 8]);
            assert_eq!(sub42(x).to_le_bytes(), [b.wrapping_sub(42); 8]);
        }
    }

    #[test]
    fn decodes_single_and_multi_part_with_crc() {
        let data: Vec<u8> = (0..3000u32).map(|i| (i * 7 % 256) as u8).collect();
        let single = decode(&encode_part(&data, "file name.bin", 3000, None)).unwrap();
        assert_eq!(single.data, data);
        assert_eq!(single.name.as_deref(), Some("file name.bin"));
        assert_eq!(single.offset, 0);
        assert!(single.crc_ok);

        let part = decode(&encode_part(
            &data[1000..2000],
            "f.bin",
            3000,
            Some((2, 1000)),
        ))
        .unwrap();
        assert_eq!(part.offset, 1000);
        assert_eq!(part.file_size, Some(3000));
        assert_eq!(part.data, &data[1000..2000]);
        assert!(part.crc_ok);
    }

    #[test]
    fn claimed_sizes_and_offsets_are_not_trusted() {
        let huge = b"=ybegin part=1 line=128 size=9 name=x\r\n=ypart begin=0 end=18446744073709551615\r\nabc\r\n=yend size=3 part=1\r\n";
        assert_eq!(decode(huge).unwrap().data.len(), 3);
        let far = b"=ybegin part=1 line=128 size=9 name=x\r\n=ypart begin=9000000000 end=9000000003\r\nabc\r\n=yend size=3 part=1\r\n";
        assert_eq!(decode(far).unwrap_err(), YencError::BadOffset);
    }

    #[test]
    fn flags_corruption_and_rejects_non_yenc() {
        let data = vec![7u8; 500];
        let mut enc = encode_part(&data, "f", 500, None);
        enc[60] = enc[60].wrapping_add(1);
        assert!(!decode(&enc).unwrap().crc_ok);
        assert_eq!(
            decode(b"begin 644 file\r\nM...\r\n").unwrap_err(),
            YencError::NoHeader
        );
    }
}
