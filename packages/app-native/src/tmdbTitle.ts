// A TMDB title's page without its layout (a movie or show not in Plex): its
// details, the person's request for it and the Request button's mutation, the
// watchlist toggle, the line of facts, and the Plex rating key once Plex has
// it (the page then shows the Plex one instead). Each app draws the page (the
// phone's apps/mobile/app/tmdb/[type]/[id].tsx).
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {requestedMessage, requestsApi, requestTitle, usePlexTmdbIndex, useTmdbMovieDetail, useTmdbTvDetail} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {plexKeyOf} from "./media";
import {useCan, useUser} from "./session";
import {useOnWatchlist} from "./watchlist";

/** A request's state, in words. */
export const REQUEST_STATUS: Record<string, string> = {
    pending: "Requested, waiting for approval",
    adding: "Being added",
    approved: "Requested, on its way",
    available: "Available",
    denied: "Request denied",
};

/** "YYYY-MM-DD" as a local date, so it doesn't shift a day in some time zones. */
export function localDate(date: string | null | undefined): Date | null {
    if (!date) return null;
    const [y, m, d] = date.split("-").map(Number);
    return y && m && d ? new Date(y, m - 1, d) : null;
}

export function useTmdbTitle(type: "movie" | "tv", id: string) {
    const qc = useQueryClient();
    const can = useCan();
    const user = useUser();
    const movie = useTmdbMovieDetail(type === "movie" ? id : undefined);
    const tv = useTmdbTvDetail(type === "tv" ? id : undefined);
    const detail = type === "movie" ? movie.data : tv.data;
    const error = type === "movie" ? movie.error : tv.error;
    const {data: index} = usePlexTmdbIndex();
    const title = movie.data?.title ?? tv.data?.name ?? "";
    const date = movie.data?.release_date ?? tv.data?.first_air_date ?? "";
    const year = date.slice(0, 4);
    const mine = useQuery({queryKey: ["requests", "mine"], queryFn: requestsApi.mine, enabled: !user.isGuest});
    const watchlist = useOnWatchlist(detail ? {mediaType: type, tmdbId: Number(id), title, year: Number(year) || undefined, poster: detail.poster_path ?? undefined} : undefined);
    const request = useMutation({
        mutationFn: () => requestTitle(type, Number(id), detail?.poster_path),
        onSuccess: r => {
            toast.success(requestedMessage(r));
            return qc.invalidateQueries({queryKey: ["requests"]});
        },
        onError: (e: Error) => toast.error(e.message),
    });
    const meta = [year, movie.data?.runtime ? `${movie.data.runtime} min` : undefined,
        tv.data ? `${tv.data.number_of_seasons} season${tv.data.number_of_seasons === 1 ? "" : "s"}` : undefined,
        detail?.vote_average ? `★ ${detail.vote_average.toFixed(1)}` : undefined].filter((p): p is string => !!p);
    return {
        movie, tv, detail, error, title, year,
        /** Year, length or seasons, and the TMDB score. */
        meta,
        /** Plex's rating key once Plex has the title: show its Plex page instead. */
        inPlex: plexKeyOf(index, type, id),
        /** This person's request for it, if any. */
        existing: mine.data?.find(r => r.mediaType === type && r.tmdbId === Number(id)),
        canRequest: can("arr.request"),
        /** Adding it skips approval ("Add" rather than "Request"). */
        autoApproved: can("requests.auto"),
        request,
        watchlist,
    };
}
