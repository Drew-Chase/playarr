// The person's own star rating of a Plex title, as the web's StarRating
// (apps/web/src/components/media/StarRating.tsx): half a star to five stars
// in halves, kept in Plex (which stores 0 to 10, two points a star). The
// shared guest account is many people, so it has no rating of its own. Each
// app draws the picker (the TV: a dialog of five stars that Left and Right
// change by half a star; the phone: the same dialog, tapped in halves).
import {useEffect, useState} from "react";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {ApiError, errorText, plexApi, type PlexMediaItem} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {useUser} from "./session";

/** Plex's 0 to 10 as stars (0 when not rated). */
export const toStars = (rating?: number | null) => (rating && rating > 0 ? rating / 2 : 0);

/** Every rating that can be given, best first. */
export const STAR_STEPS = [5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1, 0.5];

/** "4½ stars", "1 star", "Not rated". */
export function starsText(stars: number): string {
    if (!stars) return "Not rated";
    const whole = Math.floor(stars);
    const half = stars - whole >= 0.5;
    const number = `${whole || ""}${half ? "½" : ""}`;
    return `${number} star${stars <= 1 ? "" : "s"}`;
}

/**
 * The signed-in person's rating of `item`: its stars (0 when not rated),
 * whether they may rate (not the guest account), and `rate` (null clears
 * it). The change shows at once and is undone if Plex refuses it.
 */
export function useRating(item: PlexMediaItem | undefined) {
    const qc = useQueryClient();
    const user = useUser();
    const [stars, setStars] = useState(toStars(item?.userRating));
    useEffect(() => setStars(toStars(item?.userRating)), [item?.ratingKey, item?.userRating]);
    const save = useMutation({
        mutationFn: (value: number | null) => plexApi.rate(item!.ratingKey, value),
        onMutate: value => {
            const before = stars;
            setStars(value ?? 0);
            return before;
        },
        onError: (e, _value, before) => {
            setStars(before ?? 0);
            // No ApiError: the request never got an answer (the server is down or out of reach)
            toast.error(e instanceof ApiError ? `Couldn't save your rating: ${errorText(e.message)}` : "Couldn't save your rating: can't reach Playarr");
        },
        onSuccess: (_data, value) => toast.success(value ? `Rated ${starsText(value)}` : "Rating cleared"),
        onSettled: () => {
            void qc.invalidateQueries({queryKey: ["plex", "metadata", item?.ratingKey]});
            void qc.invalidateQueries({queryKey: ["plex", "library"]});
        },
    });
    return {
        stars,
        canRate: !!item && !user.isGuest,
        isPending: save.isPending,
        /** Rate it (0 or null clears the rating). */
        rate: (value: number | null) => {
            if (!item) return;
            const next = value || null;
            if ((next ?? 0) === stars) return;
            save.mutate(next);
        },
    };
}
