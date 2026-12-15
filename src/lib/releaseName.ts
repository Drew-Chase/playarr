/**
 * Best-effort parse of a scene/usenet release name into something readable:
 *   "Star.Wars.Andor.S02E08.1080p.DSNP.WEB-DL.DDP5.1.H.265-Lup1n"
 *     → {title: "Star Wars Andor", episode: "S02E08", quality: "1080p"}
 *   "Dune.Part.Two.2024.2160p.UHD.BluRay.x265-GROUP"
 *     → {title: "Dune Part Two", year: "2024", quality: "2160p"}
 * Falls back to the raw name (with separators cleaned) when no marker is found.
 */
export interface ParsedRelease
{
    title: string;
    episode?: string;
    year?: string;
    quality?: string;
    source?: string;
    /** The release group after the last dash ("…x264-GRP" → "GRP"). */
    group?: string;
}

const QUALITY = /\b(2160p|4k|1080p|1080i|720p|576p|480p)\b/i;
const SOURCE = /\b(remux|blu-?ray|bdrip|web-?dl|webrip|web|hdtv|dvdrip|hdrip)\b/i;
const EPISODE = /\b(s\d{1,2}(?:e\d{1,3}(?:-?e\d{1,3})?)?|\d{1,2}x\d{2})\b/i;
const YEAR = /\b(19\d{2}|20\d{2})\b/g;

const SOURCE_LABEL: Record<string, string> = {
    remux: "Remux", bluray: "BluRay", bdrip: "BDRip", webdl: "WEB-DL", webrip: "WEBRip",
    web: "WEB", hdtv: "HDTV", dvdrip: "DVDRip", hdrip: "HDRip",
};

function clean(s: string): string
{
    return s.replace(/[._]+/g, " ").replace(/\s+-\s*$/, "").replace(/\s{2,}/g, " ").trim();
}

export function parseReleaseName(raw: string): ParsedRelease
{
    const parsed = parseParts(raw);
    const group = raw.replace(/\.(mkv|mp4|avi|nzb|torrent)$/i, "").match(/-([A-Za-z0-9]+)(?:\[[^\]]*\])?$/)?.[1];
    // "WEB-DL" at the very end is a source, not a group
    return group && !/^(dl|rip)$/i.test(group) ? {...parsed, group} : parsed;
}

function parseParts(raw: string): ParsedRelease
{
    // Drop a trailing file extension if the client reports a file name
    const name = raw.replace(/\.(mkv|mp4|avi|nzb|torrent)$/i, "");
    const spaced = name.replace(/[._]+/g, " ");

    const quality = spaced.match(QUALITY)?.[1];
    const sourceMatch = spaced.match(SOURCE)?.[1];
    const source = sourceMatch ? SOURCE_LABEL[sourceMatch.replace(/-/g, "").toLowerCase()] : undefined;

    const ep = spaced.match(EPISODE);
    if (ep && ep.index !== undefined && ep.index > 0)
    {
        return {
            title: clean(spaced.slice(0, ep.index)),
            episode: ep[1].toUpperCase().replace("X", "x"),
            quality: quality?.toLowerCase() === "4k" ? "2160p" : quality,
            source,
        };
    }

    // The release year is the last year-like number ahead of the quality tags,
    // so titles containing one ("Blade Runner 2049 2017") keep it.
    const tagAt = [spaced.search(QUALITY), spaced.search(SOURCE)].filter(i => i > 0);
    const limit = tagAt.length ? Math.min(...tagAt) : spaced.length;
    const years = [...spaced.matchAll(YEAR)].filter(m => m.index! > 0 && m.index! < limit);
    const yr = years[years.length - 1];
    if (yr)
    {
        return {title: clean(spaced.slice(0, yr.index)), year: yr[1], quality, source};
    }

    // No marker: cut at the quality/source tag if present
    const cut = [spaced.search(QUALITY), spaced.search(SOURCE)].filter(i => i > 0);
    const title = cut.length ? clean(spaced.slice(0, Math.min(...cut))) : clean(spaced);
    return {title: title || clean(name), quality, source};
}
