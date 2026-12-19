// Which version of a title its page's Play buttons start, as the web's
// VersionPicker (apps/web/src/components/media/VersionPicker.tsx): a title
// with several files (4K and 1080p, a director's cut) offers each one with
// its resolution, codec and size. The choice lasts while the page is open,
// as the web keeps it in the page's address; the player also lets you
// change it while watching.
import {useEffect, useState} from "react";
import {findVersion, type PlexMedia, type PlexMediaItem, versionDetail, versionNames} from "@playarr/core";

export interface VersionOption {
    /** The version's media id. */
    id: number;
    name: string;
    /** Container, bit rate and size. */
    detail: string;
}

/**
 * The versions of `item` (none when it has one file, or is a show or season
 * that plays an episode), the chosen one, and the `version` to hand the
 * player: undefined for the first, which is what the player plays anyway.
 */
export function useVersionChoice(item: PlexMediaItem | undefined) {
    const [chosenId, setChosenId] = useState<number>();
    // Another title on the same page (an episode's page moving on) starts from its first version
    useEffect(() => setChosenId(undefined), [item?.ratingKey]);
    const media: PlexMedia[] = item?.Media ?? [];
    // Two files of the same quality are told apart by bit rate in the name, not only in the detail
    const names = versionNames(media);
    const options: VersionOption[] = media.length > 1 ? media.map((m, i) => ({id: Number(m.id), name: names[i], detail: versionDetail(m)})) : [];
    const chosen = item ? findVersion(item, chosenId) : undefined;
    const index = chosen ? media.indexOf(chosen) : -1;
    return {
        options,
        /** The version Play starts (the first unless another was chosen). */
        chosen,
        /** For the player's `v`: undefined for the first version. */
        version: index > 0 ? Number(chosen!.id) : undefined,
        choose: (id: number) => setChosenId(id),
    };
}
