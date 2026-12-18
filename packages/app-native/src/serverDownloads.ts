// What the Server area's Downloads sections share between the phone and the
// TV that draws nothing: the downloader's schedule line, its news servers'
// colours and success rate, the indexer search's filters and sorting, the
// indexer statistics' periods and totals, and the header index's choices and
// actions. Each app draws its own rows, sheets or panels with them.
import {useMemo} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {
    type GrabTarget, headerIndexApi, type HeaderIndexSettings, type IndexerOutcome, type IndexerStatsResponse, type JobFile, type LimitStatus,
    parseReleaseName, scheduleLabel, type SearchKind, type SearchPurpose, type SearchQuery, type SearchResponse, type SearchResult, type ServerDays,
} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {count, errorText} from "./downloads";

/* The downloader */

/** When the schedule next changes the speed limit, in words; null when it doesn't. */
export function nextLimitChange(limit: LimitStatus): string | null {
    if (!limit.next) return null;
    const d = new Date(limit.next.at * 1000);
    const today = d.toDateString() === new Date().toDateString();
    const time = d.toLocaleTimeString(undefined, {hour: "2-digit", minute: "2-digit"});
    return `${scheduleLabel(limit.next.action, limit.next.limit)} ${today ? "at" : `${d.toLocaleDateString(undefined, {weekday: "short"})} at`} ${time}`;
}

/** One colour per news server in the order of the settings, as on the web. */
const NEWS_SERVER_COLORS = ["#1fa866", "#3b82f6", "#d97706", "#a855f7"];
export const newsServerColor = (i: number) => NEWS_SERVER_COLORS[i] ?? "#71717a";

/** The share of articles a news server had, as "99.5%". */
export function articleSuccessRate(s: ServerDays): string {
    const asked = s.articles + s.missing;
    if (!asked) return "–";
    const pct = s.articles / asked * 100;
    return `${pct === 100 ? "100" : (Math.floor(pct * 10) / 10).toFixed(1)}%`;
}

/** A day ("2025-03-04") in the reader's words. */
export const dayOf = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00`).toLocaleDateString(undefined, opts);

/** A par2 file's kind in words; null for an ordinary file. */
export function jobFileKind(f: JobFile): string | null {
    if (f.kind.kind === "par2_index") return "par2 index";
    if (f.kind.kind === "par2_volume") return `par2 · ${f.kind.blocks} blocks`;
    return null;
}

/* Indexer search */

const RELEASE_LANGUAGES: [RegExp, string][] = [
    [/\bmulti\b/i, "Multi"], [/\b(german|deutsch)\b/i, "German"], [/\b(french|vff|vfq|truefrench)\b/i, "French"],
    [/\b(spanish|espanol|castellano)\b/i, "Spanish"], [/\b(ita|italian)\b/i, "Italian"], [/\bdutch\b/i, "Dutch"],
    [/\b(nordic|swedish|danish|norwegian|finnish)\b/i, "Nordic"], [/\b(russian|rus)\b/i, "Russian"], [/\b(japanese|jpn)\b/i, "Japanese"],
    [/\b(korean|kor)\b/i, "Korean"], [/\b(hindi)\b/i, "Hindi"], [/\b(polish|pl)\b/i, "Polish"],
];

/** A release's language, read from its name; English when it names none. */
export function releaseLanguage(title: string): string {
    const spaced = title.replace(/[._]+/g, " ");
    return RELEASE_LANGUAGES.find(([re]) => re.test(spaced))?.[1] ?? "English";
}

/** A search result with its name read as title, episode, quality and language. */
export type IndexerResultRow = SearchResult & { parsed: ReturnType<typeof parseReleaseName>; language: string; quality: string };
export type ResultSort = "age" | "size" | "grabs" | "title";

export const RESULT_SIZES: { key: string; label: string; test: (b: number) => boolean }[] = [
    {key: "any", label: "Any size", test: () => true},
    {key: "s", label: "Under 1 GB", test: b => b < 1e9},
    {key: "m", label: "1 to 5 GB", test: b => b >= 1e9 && b < 5e9},
    {key: "l", label: "5 to 20 GB", test: b => b >= 5e9 && b < 20e9},
    {key: "xl", label: "20 GB and up", test: b => b >= 20e9},
];
export const RESULT_SORTS: { key: ResultSort; label: string }[] = [
    {key: "age", label: "Newest"}, {key: "size", label: "Largest"}, {key: "grabs", label: "Most grabbed"}, {key: "title", label: "Title"},
];

/** Where a result goes by default: TV to Sonarr, movies to Radarr. */
export function arrFor(r: SearchResult): GrabTarget | null {
    if (r.categories.some(c => c >= 5000 && c < 6000)) return "sonarr";
    if (r.categories.some(c => c >= 2000 && c < 3000)) return "radarr";
    return null;
}

export const GRAB_TARGET_NAME: Record<GrabTarget, string> = {playarr: "Playarr's downloader", sonarr: "Sonarr", radarr: "Radarr"};

/** The downloader's category a result goes to by default ("tv" or "movies"), when the downloader has it. */
export function defaultGrabCategory(r: SearchResult, categories: { name: string }[] | undefined): string | undefined {
    const suggested = arrFor(r);
    const cat = suggested === "sonarr" ? "tv" : suggested === "radarr" ? "movies" : undefined;
    return categories?.some(c => c.name === cat) ? cat : undefined;
}

export interface ResultFilters {
    indexer: string;
    quality: string;
    language: string;
    size: string;
    category: string;
    sort: ResultSort;
}

export const NO_RESULT_FILTERS: ResultFilters = {indexer: "all", quality: "any", language: "any", size: "any", category: "any", sort: "age"};

/** The results read, what they can be filtered by, and those that pass the filters in their order. */
export function useIndexerResults(data: SearchResponse | undefined, f: ResultFilters) {
    const rows: IndexerResultRow[] = useMemo(() => (data?.results ?? []).map(r => {
        const parsed = parseReleaseName(r.title);
        return {...r, parsed, language: releaseLanguage(r.title), quality: parsed.quality ?? "Other"};
    }), [data]);
    const facets = useMemo(() => ({
        indexers: [...new Set(rows.map(r => r.indexer))],
        qualities: [...new Set(rows.map(r => r.quality))],
        languages: [...new Set(rows.map(r => r.language))].sort(),
        categories: [...new Set(rows.flatMap(r => r.categories.map(c => Math.floor(c / 1000) * 1000)))],
    }), [rows]);
    const {indexer, quality, language, size, category, sort} = f;
    const shown = useMemo(() => {
        const sizeTest = RESULT_SIZES.find(s => s.key === size)!.test;
        const list = rows.filter(r =>
            (indexer === "all" || r.indexer === indexer || r.also_on.includes(indexer))
            && (quality === "any" || r.quality === quality)
            && (language === "any" || r.language === language)
            && (category === "any" || r.categories.some(c => Math.floor(c / 1000) * 1000 === Number(category)))
            && sizeTest(r.size));
        const by: Record<ResultSort, (a: IndexerResultRow, b: IndexerResultRow) => number> = {
            age: (a, b) => (b.published ?? 0) - (a.published ?? 0),
            size: (a, b) => b.size - a.size,
            grabs: (a, b) => (b.grabs ?? -1) - (a.grabs ?? -1),
            title: (a, b) => a.title.localeCompare(b.title),
        };
        return [...list].sort(by[sort]);
    }, [rows, indexer, quality, language, category, size, sort]);
    return {rows, facets, shown};
}

const str = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;
const num = (v: string | string[] | undefined) => (str(v) ? Number(str(v)) : undefined);

/** The route parameters indexerSearchParams wrote (the item menu's link), read back as a search; null when they hold none. */
export function indexerQueryFromParams(params: Record<string, string | string[] | undefined>): SearchQuery | null {
    const q: SearchQuery = {
        q: str(params.q), kind: str(params.kind) as SearchKind | undefined, imdbid: str(params.imdbid),
        tvdbid: num(params.tvdbid), tmdbid: num(params.tmdbid), season: num(params.season), ep: num(params.ep),
    };
    return q.q || q.imdbid || q.tvdbid || q.tmdbid ? q : null;
}

/** A key that changes when the search parameters do, so a screen already open follows a new link. */
export const indexerParamsKey = (params: Record<string, string | string[] | undefined>) =>
    ["q", "kind", "imdbid", "tvdbid", "tmdbid", "season", "ep"].map(k => str(params[k]) ?? "").join("|");

/* Indexer statistics */

export const INDEXER_PERIODS = [{days: 7, label: "7 days"}, {days: 30, label: "30 days"}, {days: 90, label: "90 days"}];
export const SEARCH_PURPOSE: Record<SearchPurpose, { label: string; icon: string }> = {
    interactive: {label: "Playarr", icon: "mdi:magnify"},
    automatic: {label: "Sonarr & Radarr", icon: "mdi:robot-outline"},
    rss: {label: "RSS", icon: "mdi:rss"},
};
/** Searches per page of the indexers' search history. */
export const SEARCH_PAGE = 25;

/** A response time: "850 ms" or "1.2 s". */
export const formatMs = (n: number | null | undefined) => n == null ? "–" : n >= 1000 ? `${(n / 1000).toFixed(1)} s` : `${n} ms`;
export const longDay = (day: string) => dayOf(day, {weekday: "short", month: "short", day: "numeric"});
export const shortDay = (day: string) => dayOf(day, {month: "short", day: "numeric"});

/** Every day from `from` to `to` (UTC dates), so days without use show as zero. */
export function allDays(from: string, to: string): string[] {
    const out: string[] = [];
    for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
        out.push(d.toISOString().slice(0, 10));
    }
    return out;
}

/** What each indexer said to a search, in a line: "✓ NZBgeek 12  ✕ Other". */
export function outcomeText(list: IndexerOutcome[] | null): string | null {
    if (!list?.length) return null;
    return list.map(o => `${o.status === "ok" ? "✓" : o.status === "error" ? "✕" : "–"} ${o.name}${o.status === "ok" ? ` ${o.count}` : ""}`).join("  ");
}

/** Every indexer's figures added up, the response time weighted by answered queries. */
export function useIndexerTotals(data: IndexerStatsResponse | undefined) {
    return useMemo(() => {
        const t = {queries: 0, grabs: 0, failures: 0, ms: 0, answered: 0};
        for (const ix of data?.indexers ?? []) {
            t.queries += ix.totals.queries;
            t.grabs += ix.totals.grabs;
            t.failures += ix.totals.failures;
            t.ms += (ix.totals.avg_ms ?? 0) * ix.totals.answered;
            t.answered += ix.totals.answered;
        }
        return {...t, avgMs: t.answered ? Math.round(t.ms / t.answered) : null};
    }, [data]);
}

/* Header indexing */

export const HEADER_INDEX_KEY = ["header-index"];

/** Settings, newsgroups and releases; each refreshes the page, as the web's useHeaderIndexActions. */
export function useHeaderIndexActions() {
    const qc = useQueryClient();
    const refresh = () => qc.invalidateQueries({queryKey: HEADER_INDEX_KEY});
    const onError = (e: unknown) => void toast.error(errorText(e));
    return {
        saveSettings: useMutation({mutationFn: (s: HeaderIndexSettings) => headerIndexApi.saveSettings(s), onError, onSuccess: refresh}),
        addGroup: useMutation({
            mutationFn: headerIndexApi.addGroup, onError,
            onSuccess: g => {
                toast.success(`Reading ${g.name} from the next run`);
                return refresh();
            },
        }),
        setGroup: useMutation({
            mutationFn: ({name, enabled}: { name: string; enabled: boolean }) => headerIndexApi.setGroup(name, enabled), onError, onSuccess: refresh,
        }),
        removeGroup: useMutation({mutationFn: headerIndexApi.removeGroup, onError, onSuccess: refresh}),
        grab: useMutation({
            mutationFn: headerIndexApi.grab, onError,
            onSuccess: r => {
                toast.success(r.message);
                return refresh();
            },
        }),
        removeRelease: useMutation({mutationFn: headerIndexApi.removeRelease, onError, onSuccess: refresh}),
    };
}

/** A numeric header index setting with its choices. */
export type HeaderChoice = { key: keyof HeaderIndexSettings; label: string; help: string; options: number[]; format: (n: number) => string };

export const HEADER_CHOICES: HeaderChoice[] = [
    {key: "every_minutes", label: "How often", help: "Each run reads what was posted since the last one", options: [5, 15, 30, 60, 180, 360],
        format: n => n < 60 ? `Every ${n} minutes` : n === 60 ? "Every hour" : `Every ${n / 60} hours`},
    {key: "initial_articles", label: "A new newsgroup starts with", help: "Its newest articles; more reads further back at the first run",
        options: [5_000, 20_000, 100_000, 500_000], format: n => `${count(n)} articles`},
    {key: "backfill_days", label: "Go back", help: "Older posts are read a part at a time, each run, until this far back",
        options: [0, 1, 7, 30, 90, 365], format: n => n === 0 ? "Not at all" : n === 1 ? "1 day" : `${n} days`},
    {key: "min_completion", label: "Release a post when", help: "Posts nobody adds to for 2 hours; complete ones are released at once",
        options: [90, 95, 98, 100], format: n => n === 100 ? "All of it is there" : `${n}% is there`},
    {key: "min_size_mb", label: "Skip posts smaller than", help: "Leaves out samples, pictures and loose files",
        options: [0, 20, 100, 500], format: n => n === 0 ? "Keep everything" : `${n} MB`},
];

/** A choice's options, with the current value kept when it isn't one of them. */
export const headerChoiceOptions = (c: HeaderChoice, value: number) => [...new Set([...c.options, value])].sort((a, b) => a - b);

/** The release list's filters, by Newznab category. */
export const HEADER_FILTERS: { key: string; title: string; category: number | null }[] = [
    {key: "all", title: "All", category: null},
    {key: "tv", title: "TV", category: 5000},
    {key: "movies", title: "Movies", category: 2000},
    {key: "other", title: "Other", category: 8000},
];
/** Releases per page. */
export const HEADER_PAGE = 25;
