import type {TmdbPerson, TmdbPersonCredit} from "./types.ts";

/** TMDB talk-show and news genres: appearances, not roles. */
const APPEARANCE_GENRES = [10767, 10763];
const SELF_ROLE = /^(self|himself|herself|themselves|narrator \(voice\)|host)\b/i;

export type CreditSort = "popular" | "newest";

/** A credit with repeated TV rows (one per character or job) folded into one. */
export interface MergedCredit extends TmdbPersonCredit {
    /** Characters or jobs, joined for display. */
    roleLabel: string;
}

export function creditTitle(c: TmdbPersonCredit): string {
    return c.title || c.name || "Untitled";
}

export function creditDate(c: TmdbPersonCredit): string {
    return c.release_date || c.first_air_date || "";
}

export function creditYear(c: TmdbPersonCredit): string {
    return creditDate(c).slice(0, 4);
}

/**
 * TMDB lists a person once per character or job on the same title, so a show
 * can appear several times. Fold those into one entry per title.
 */
export function mergeCredits(credits: TmdbPersonCredit[], field: "character" | "job"): MergedCredit[] {
    const byTitle = new Map<string, MergedCredit>();
    for (const credit of credits) {
        const key = `${credit.media_type}-${credit.id}`;
        const label = credit[field]?.trim() ?? "";
        const existing = byTitle.get(key);
        if (!existing) {
            byTitle.set(key, {...credit, roleLabel: label});
            continue;
        }
        if (label && !existing.roleLabel.split(" / ").includes(label)) {
            existing.roleLabel = existing.roleLabel ? `${existing.roleLabel} / ${label}` : label;
        }
        if (credit.episode_count) {
            existing.episode_count = Math.max(existing.episode_count ?? 0, credit.episode_count);
        }
    }
    return [...byTitle.values()];
}

/** Talk shows, news, award shows and "Self" roles. */
export function isAppearance(credit: TmdbPersonCredit): boolean {
    if (credit.genre_ids?.some(g => APPEARANCE_GENRES.includes(g))) return true;
    return !!credit.character && SELF_ROLE.test(credit.character.trim());
}

export function sortCredits<T extends TmdbPersonCredit>(credits: T[], sort: CreditSort): T[] {
    const sorted = [...credits];
    if (sort === "newest") {
        // Undated (announced) titles first, then newest release
        sorted.sort((a, b) => {
            const da = creditDate(a), db = creditDate(b);
            if (!da && !db) return b.popularity - a.popularity;
            if (!da) return -1;
            if (!db) return 1;
            return db.localeCompare(da);
        });
    } else {
        // Vote count tracks how well known a title is better than raw popularity
        sorted.sort((a, b) => (b.vote_count + b.popularity * 10) - (a.vote_count + a.popularity * 10));
    }
    return sorted;
}

/** Age in whole years, at death when there is a death date. */
export function age(birthday: string | null, deathday: string | null): number | null {
    if (!birthday) return null;
    const born = new Date(birthday);
    const end = deathday ? new Date(deathday) : new Date();
    if (isNaN(born.getTime()) || isNaN(end.getTime())) return null;
    let years = end.getFullYear() - born.getFullYear();
    const beforeBirthday = end.getMonth() < born.getMonth()
        || (end.getMonth() === born.getMonth() && end.getDate() < born.getDate());
    if (beforeBirthday) years--;
    return years;
}

export function formatDate(date: string | null): string | null {
    if (!date) return null;
    const d = new Date(`${date}T00:00:00`);
    if (isNaN(d.getTime())) return null;
    return d.toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"});
}

/** Backdrop of the person's best-known acting role, for the page hero. */
export function heroBackdrop(person: TmdbPerson): string | null {
    const cast = person.combined_credits?.cast ?? [];
    const best = cast
        .filter(c => c.backdrop_path && !isAppearance(c))
        .sort((a, b) => b.vote_count - a.vote_count)[0];
    return best?.backdrop_path ?? null;
}

/** Profile photos then tagged stills, deduped, for the gallery. */
export function galleryImages(person: TmdbPerson) {
    const seen = new Set<string>();
    const images = [
        ...(person.images?.profiles ?? []),
        ...(person.tagged_images?.results ?? []),
    ];
    return images.filter(img => {
        if (!img.file_path || seen.has(img.file_path)) return false;
        seen.add(img.file_path);
        return true;
    }).slice(0, 40);
}
