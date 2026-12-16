import {useMetadata} from "./usePlex.ts";
import {useTmdbLogo} from "./useTmdbLogo.ts";
import {plexImage} from "../lib/utils.ts";
import type {PlexMediaItem} from "../lib/types.ts";

/** Plex clear-logo path, if the item's metadata includes one. */
function clearLogoPath(item: PlexMediaItem | undefined): string | undefined {
    return item?.Image?.find(image => image.type === "clearLogo")?.url;
}

/**
 * Title logo for an item: Plex's clear logo first (the owning show's for
 * seasons and episodes), then TMDB's logo as a fallback.
 */
export function usePlexLogo(item: PlexMediaItem | undefined): { logoUrl: string | null } {
    const showKey = item?.type === "season" ? item.parentRatingKey
        : item?.type === "episode" ? item.grandparentRatingKey
            : undefined;

    // List items may not carry Image, so fetch full metadata (cached) when it's missing
    const needsOwnMetadata = !!item && !showKey && item.Image === undefined;
    const {data: ownMetadata} = useMetadata(needsOwnMetadata ? item!.ratingKey : "");
    const {data: showMetadata} = useMetadata(showKey ?? "");

    const plexPath = clearLogoPath(item) ?? clearLogoPath(showMetadata) ?? clearLogoPath(ownMetadata);
    const {logoUrl: tmdbLogoUrl} = useTmdbLogo(item, !plexPath);

    if (plexPath) return {logoUrl: plexImage(plexPath, 800, 400)};
    return {logoUrl: tmdbLogoUrl};
}
