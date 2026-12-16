import {keepPreviousData, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {requestedMessage, requestsApi} from "../lib/requests.ts";
import type {NewTitleRequest, RequestLimit, RequestOptions, TitleRequest} from "../lib/requests.ts";
import {useAuth} from "../providers/AuthProvider.tsx";

const KEY = ["requests"];
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

/** Everyone's requests in one state. */
export function useRequests(status: string, page: number) {
    return useQuery({queryKey: [...KEY, "list", status, page], queryFn: () => requestsApi.list(status, page), placeholderData: keepPreviousData});
}

/** The signed-in user's own requests. */
export function useMyRequests() {
    const {can} = useAuth();
    return useQuery({queryKey: [...KEY, "mine"], queryFn: requestsApi.mine, enabled: can("arr.request")});
}

/** Requests waiting for this user's approval, and news about their own. */
export function useRequestSummary() {
    const {can} = useAuth();
    return useQuery({
        queryKey: [...KEY, "summary"],
        queryFn: requestsApi.summary,
        enabled: can("arr.request") || can("requests.manage"),
        refetchInterval: 60_000,
        retry: false,
    });
}

export function useRequestQuota(enabled: boolean) {
    return useQuery({queryKey: [...KEY, "quota"], queryFn: requestsApi.quota, enabled});
}

export function useRequestLimits() {
    return useQuery({queryKey: [...KEY, "limits"], queryFn: requestsApi.limits});
}

/** Refresh what a new or approved request changes, in Radarr and Sonarr too. */
export function useRefreshRequests() {
    const qc = useQueryClient();
    return () => {
        void qc.invalidateQueries({queryKey: KEY});
        void qc.invalidateQueries({queryKey: ["radarr", "movies"]});
        void qc.invalidateQueries({queryKey: ["sonarr", "series"]});
    };
}

export function useRequestTitle() {
    const refresh = useRefreshRequests();
    return useMutation({
        mutationFn: (request: NewTitleRequest | (() => Promise<TitleRequest>)) => typeof request === "function" ? request() : requestsApi.create(request),
        onSuccess: r => {
            toast.success(requestedMessage(r));
            refresh();
        },
        onError: e => toast.error("Couldn't request this title", {description: errorText(e)}),
    });
}

type Decision =
    | { kind: "approve"; request: TitleRequest; options?: RequestOptions }
    | { kind: "edit"; request: TitleRequest; options: RequestOptions }
    | { kind: "deny"; request: TitleRequest; reason: string }
    | { kind: "remove"; request: TitleRequest };

const DONE: Record<Decision["kind"], string> = {approve: "Approved", edit: "Changed", deny: "Denied", remove: "Removed the request for"};

/** Approve, change, deny or remove a request. */
export function useDecideRequest() {
    const refresh = useRefreshRequests();
    return useMutation({
        mutationFn: async (d: Decision) => {
            const id = d.request.id;
            if (d.kind === "remove") return requestsApi.remove(id);
            if (d.kind === "deny") return requestsApi.deny(id, d.reason);
            if (d.options) await requestsApi.edit(id, d.options);
            return d.kind === "approve" ? requestsApi.approve(id) : undefined;
        },
        onSuccess: (_, d) => toast.success(`${DONE[d.kind]} "${d.request.title}"`),
        onError: (e, d) => toast.error(`That didn't work for "${d.request.title}"`, {description: errorText(e)}),
        onSettled: refresh,
    });
}

export function useSetRequestLimit() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({subject, limit}: { subject: string; limit: RequestLimit }) => requestsApi.setLimit(subject, limit),
        onSuccess: () => toast.success("Limit saved"),
        onError: e => toast.error("Couldn't save the limit", {description: errorText(e)}),
        onSettled: () => void qc.invalidateQueries({queryKey: KEY}),
    });
}
