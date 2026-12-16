import type {TmdbCastMember, TmdbVideo} from "./types.ts";

/** A TMDB image at a given size, or "" without a path. */
export function tmdbImage(path: string | null, size = "w500"): string {
    if (!path) return "";
    return `https://image.tmdb.org/t/p/${size}${path}`;
}


/** TMDB cast as rows for the shared cast strip. */
export function tmdbCastPeople(cast: TmdbCastMember[] | undefined) {
    return (cast ?? []).slice(0, 30).map(member => ({
        key: `${member.id}-${member.character}`,
        name: member.name,
        role: member.character,
        imageUrl: member.profile_path ? tmdbImage(member.profile_path, "w185") : undefined,
        href: `/person/${member.id}`,
    }));
}

/** The YouTube trailer, or a teaser when there is no trailer. */
export function pickTrailer(videos: TmdbVideo[] | undefined): TmdbVideo | undefined {
    return videos?.find(v => v.type === "Trailer" && v.site === "YouTube")
        ?? videos?.find(v => v.type === "Teaser" && v.site === "YouTube");
}
