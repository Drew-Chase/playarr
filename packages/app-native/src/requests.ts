// The Requests screen without its layout, shared by the phone
// (apps/mobile/app/requests.tsx) and the TV (apps/android-tv/src/requests):
// what each state is called, the line under a request, approving, denying
// and removing one, everyone's requests in one state a page at a time, your
// own, how many more you may ask for, and the Discover rows of titles Plex
// doesn't have. The Request button's own mutation is useTmdbTitle's.
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {api, type DiscoverResults, requestsApi, type TitleRequest, type TmdbGenreGroup, type TmdbItem, usePlexTmdbIndex} from "@playarr/core";
import {colors} from "@playarr/theme";
import {toast} from "@playarr/ui-native";
import {useCan, useUser} from "./session";

/** A request's state as the Requests screen says it, with its colour. */
export const REQUEST_STATE: Record<string, { text: string; color: string }> = {
    pending: {text: "Waiting for approval", color: colors.warning.DEFAULT},
    adding: {text: "Being added", color: colors.primary.DEFAULT},
    approved: {text: "On its way", color: colors.primary.DEFAULT},
    available: {text: "Available", color: colors.success.DEFAULT},
    denied: {text: "Denied", color: colors.danger.DEFAULT},
};

/** A state's words and colour, for states this version doesn't know too. */
export const requestState = (status: string) => REQUEST_STATE[status] ?? {text: status, color: colors.default[500]};

/** Unix seconds as "just now", "5 min ago", "3 days ago" or a date. */
export function requestAgo(seconds: number): string {
    const minutes = Math.max(0, Date.now() / 60_000 - seconds / 60);
    if (minutes < 2) return "just now";
    if (minutes < 60) return `${Math.round(minutes)} min ago`;
    if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
    if (minutes < 1440 * 14) return `${Math.round(minutes / 1440)} days ago`;
    return new Date(seconds * 1000).toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"});
}

/**
 * The line under a request: who asked, when and who decided, for people who
 * manage them; when it was asked for, arrived or was denied, for your own.
 */
export function requestStory(request: TitleRequest, manage?: boolean): string | null {
    if (manage) {
        return [request.user?.title, requestAgo(request.requestedAt), request.decidedBy && request.status !== "pending"
            ? `${request.status === "denied" ? "denied" : "approved"} by ${request.decidedBy}` : null].filter(Boolean).join(" · ");
    }
    switch (request.status) {
        case "pending":
            return `Requested ${requestAgo(request.requestedAt)}`;
        case "available":
            return `Arrived ${requestAgo(request.availableAt ?? request.requestedAt)}`;
        case "denied":
            return `Denied ${requestAgo(request.decidedAt ?? request.requestedAt)}`;
        case "approved":
            return "It will be here once it's out and downloaded";
        default:
            return null;
    }
}

/** Refresh what a decision changes, in Radarr and Sonarr too. */
export function useRefreshRequests() {
    const qc = useQueryClient();
    return () => {
        void qc.invalidateQueries({queryKey: ["requests"]});
        void qc.invalidateQueries({queryKey: ["radarr", "movies"]});
        void qc.invalidateQueries({queryKey: ["sonarr", "series"]});
    };
}

export type RequestDecision =
    | { kind: "approve"; request: TitleRequest }
    | { kind: "deny"; request: TitleRequest; reason: string }
    | { kind: "remove"; request: TitleRequest };

const DONE: Record<RequestDecision["kind"], string> = {approve: "Approved", deny: "Denied", remove: "Removed the request for"};

/** Approve, deny or remove (take back) a request, with a toast either way. */
export function useDecideRequest(onDone?: () => void) {
    const refresh = useRefreshRequests();
    return useMutation({
        mutationFn: (d: RequestDecision) => d.kind === "approve" ? requestsApi.approve(d.request.id)
            : d.kind === "deny" ? requestsApi.deny(d.request.id, d.reason) : requestsApi.remove(d.request.id),
        onSuccess: (_, d) => {
            toast.success(`${DONE[d.kind]} "${d.request.title}"`);
            onDone?.();
        },
        onError: (e: Error, d) => toast.error(`That didn't work for "${d.request.title}": ${e.message}`),
        onSettled: refresh,
    });
}

/** The states the approval queue is filtered by. */
export const REQUEST_QUEUES = [
    {key: "pending", title: "Waiting"},
    {key: "approved", title: "Approved"},
    {key: "available", title: "Arrived"},
    {key: "denied", title: "Denied"},
];

/** What an empty queue says. */
export const REQUEST_QUEUE_EMPTY: Record<string, string> = {
    pending: "Nothing waits for approval.", approved: "No approved titles are on their way.",
    available: "No requested titles have arrived yet.", denied: "Nothing was denied.",
};

/** Everyone's requests in one state, a page at a time, for people who may approve them. */
export function useRequestQueue(status: string) {
    const list = useInfiniteQuery({
        queryKey: ["requests", "list", status],
        queryFn: ({pageParam}) => requestsApi.list(status, pageParam),
        initialPageParam: 0,
        getNextPageParam: (last, all) => all.length * last.pageSize < last.total ? all.length : undefined,
    });
    return {...list, items: list.data?.pages.flatMap(p => p.items) ?? []};
}

/** Your own requests (none for the shared guest account). */
export function useMyRequests() {
    const user = useUser();
    return useQuery({queryKey: ["requests", "mine"], queryFn: requestsApi.mine, enabled: !user.isGuest});
}

/** How many requests wait for approval, for people who manage them. */
export function useRequestSummary(enabled: boolean) {
    return useQuery({queryKey: ["requests", "summary"], queryFn: requestsApi.summary, enabled});
}

/** How many more titles you may request, as one line, when there is a limit ("3 of 5 movies left for these 7 days."). */
export function useRequestAllowance(): string | null {
    const can = useCan();
    // The server answers only people who may request
    const {data: quota} = useQuery({queryKey: ["requests", "quota"], queryFn: requestsApi.quota, enabled: can("arr.request")});
    if (!quota?.days) return null;
    const lines = ([["movies", quota.movies], ["shows", quota.shows]] as const)
        .filter(([, a]) => a)
        .map(([what, a]) => `${Math.max(0, a!.limit - a!.used)} of ${a!.limit} ${what} left`);
    return lines.length ? `${lines.join(" · ")} for these ${quota.days} days.` : null;
}

/** A TMDB title that could be requested, with its kind. */
export interface RequestableTitle {
    item: TmdbItem;
    type: "movie" | "tv";
}

/** Leave out the titles already in a library. */
function useMissing() {
    const {data: index} = usePlexTmdbIndex();
    return (items: RequestableTitle[]) => items.filter(({item, type}) => !index?.[type]?.[String(item.id)]);
}

/** A Discover list (`/discover/trending`, `/discover/upcoming`, `/discover/recent`) without what Plex has. */
export function useRequestableTitles(path: string) {
    const missing = useMissing();
    const query = useQuery({queryKey: ["discover", path], queryFn: () => api.get<DiscoverResults>(path), staleTime: 10 * 60_000});
    const items: RequestableTitle[] = [
        ...(query.data?.movies ?? []).map(item => ({item, type: "movie" as const})),
        ...(query.data?.tv ?? []).map(item => ({item, type: "tv" as const})),
    ];
    return {...query, items: missing(items)};
}

/** Popular movies in a few genres, one row each as on the web's Home, without what Plex has. */
export function useRequestableGenres() {
    const missing = useMissing();
    const query = useQuery({queryKey: ["discover", "/discover/by-genre"], queryFn: () => api.get<TmdbGenreGroup[]>("/discover/by-genre"), staleTime: 30 * 60_000});
    const rows = (query.data ?? []).map(g => ({
        id: g.genre_id, title: g.genre,
        items: missing(g.items.map(item => ({item, type: "movie" as const}))),
    }));
    return {...query, rows};
}
