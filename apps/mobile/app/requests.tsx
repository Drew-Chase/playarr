// Requests: what's trending or coming that you could ask for, where your own
// requests stand, and, for people who manage them, the ones waiting for a yes.
import {useState} from "react";
import {Alert, Image, RefreshControl, ScrollView, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {Header} from "../src/Header";
import {useInfiniteQuery, useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {api, type DiscoverResults, requestsApi, type TitleRequest, type TmdbGenreGroup, type TmdbItem, usePlexTmdbIndex} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, HubRow, Icon, Input, PosterCard, Sheet, Tabs, toast} from "@playarr/ui-native";
import {tmdbArt} from "../src/media";
import {Empty} from "../src/Page";
import {useCan, useUser} from "../src/session";

const STATUS: Record<string, { text: string; color: string }> = {
    pending: {text: "Waiting for approval", color: colors.warning.DEFAULT},
    adding: {text: "Being added", color: colors.primary.DEFAULT},
    approved: {text: "On its way", color: colors.primary.DEFAULT},
    available: {text: "Available", color: colors.success.DEFAULT},
    denied: {text: "Denied", color: colors.danger.DEFAULT},
};

type Found = { item: TmdbItem; type: "movie" | "tv" };

/** A row of TMDB titles, leaving out the ones already in a library. */
function TitleRow({title, items}: { title: string; items: Found[] }) {
    const router = useRouter();
    const {data: index} = usePlexTmdbIndex();
    const missing = items.filter(({item, type}) => !index?.[type]?.[String(item.id)]);
    if (!missing.length) return null;
    return (
        <HubRow title={title} items={missing} keyOf={({item, type}) => `${type}${item.id}`}
                renderItem={({item, type}) => (
                    <PosterCard title={item.title ?? item.name ?? ""} subtitle={(item.release_date || item.first_air_date || "").slice(0, 4)}
                                image={tmdbArt(item.poster_path)}
                                onPress={() => router.push({pathname: "/tmdb/[type]/[id]", params: {type, id: String(item.id)}})}/>
                )}/>
    );
}

function DiscoverRow({title, path}: { title: string; path: string }) {
    const {data} = useQuery({queryKey: ["discover", path], queryFn: () => api.get<DiscoverResults>(path), staleTime: 10 * 60_000});
    const items: Found[] = [
        ...(data?.movies ?? []).map(item => ({item, type: "movie" as const})),
        ...(data?.tv ?? []).map(item => ({item, type: "tv" as const})),
    ];
    return <TitleRow title={title} items={items}/>;
}

/** Popular movies in a few genres, one row each, as on the web's Home. */
function GenreRows() {
    const {data} = useQuery({queryKey: ["discover", "/discover/by-genre"], queryFn: () => api.get<TmdbGenreGroup[]>("/discover/by-genre"), staleTime: 30 * 60_000});
    return <>{(data ?? []).map(g => <TitleRow key={g.genre_id} title={g.genre} items={g.items.map(item => ({item, type: "movie" as const}))}/>)}</>;
}

const when = (seconds: number) => {
    const minutes = Math.max(0, Date.now() / 60_000 - seconds / 60);
    if (minutes < 2) return "just now";
    if (minutes < 60) return `${Math.round(minutes)} min ago`;
    if (minutes < 1440) return `${Math.round(minutes / 60)} h ago`;
    if (minutes < 1440 * 14) return `${Math.round(minutes / 1440)} days ago`;
    return new Date(seconds * 1000).toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"});
};

/** Refresh what a decision changes, in Radarr and Sonarr too. */
function useRefreshRequests() {
    const qc = useQueryClient();
    return () => {
        void qc.invalidateQueries({queryKey: ["requests"]});
        void qc.invalidateQueries({queryKey: ["radarr", "movies"]});
        void qc.invalidateQueries({queryKey: ["sonarr", "series"]});
    };
}

type Decision =
    | { kind: "approve"; request: TitleRequest }
    | { kind: "deny"; request: TitleRequest; reason: string }
    | { kind: "remove"; request: TitleRequest };

const DONE: Record<Decision["kind"], string> = {approve: "Approved", deny: "Denied", remove: "Removed the request for"};

/** Approve, deny or remove a request. */
function useDecide(onDone?: () => void) {
    const refresh = useRefreshRequests();
    return useMutation({
        mutationFn: (d: Decision) => d.kind === "approve" ? requestsApi.approve(d.request.id)
            : d.kind === "deny" ? requestsApi.deny(d.request.id, d.reason) : requestsApi.remove(d.request.id),
        onSuccess: (_, d) => {
            toast.success(`${DONE[d.kind]} "${d.request.title}"`);
            onDone?.();
        },
        onError: (e: Error, d) => toast.error(`That didn't work for "${d.request.title}": ${e.message}`),
        onSettled: refresh,
    });
}

/** Say why a request is denied; the person who asked sees it. */
function DenySheet({request, onClose}: { request: TitleRequest; onClose: () => void }) {
    const decide = useDecide(onClose);
    const [reason, setReason] = useState("");
    return (
        <Sheet isOpen onClose={onClose} title={`Deny ${request.title}?`}
               actions={<>
                   <Button variant="light" onPress={onClose}>Cancel</Button>
                   <Button color="danger" isLoading={decide.isPending} onPress={() => decide.mutate({kind: "deny", request, reason: reason.trim()})}>Deny</Button>
               </>}>
            <Input label="Reason" placeholder="Optional" value={reason} onChangeText={setReason} maxLength={300} multiline
                   description={`${request.user?.title ?? "The person who asked"} will see this.`}/>
        </Sheet>
    );
}

function RequestRow({request, manage, onDeny}: { request: TitleRequest; manage?: boolean; onDeny?: (r: TitleRequest) => void }) {
    const router = useRouter();
    const decide = useDecide();
    const status = STATUS[request.status] ?? {text: request.status, color: colors.default[500]};
    const busy = (kind: Decision["kind"]) => decide.isPending && decide.variables.kind === kind;
    const story = manage
        ? [request.user?.title, when(request.requestedAt), request.decidedBy && request.status !== "pending"
            ? `${request.status === "denied" ? "denied" : "approved"} by ${request.decidedBy}` : null].filter(Boolean).join(" · ")
        : request.status === "pending" ? `Requested ${when(request.requestedAt)}`
            : request.status === "available" ? `Arrived ${when(request.availableAt ?? request.requestedAt)}`
                : request.status === "denied" ? `Denied ${when(request.decidedAt ?? request.requestedAt)}`
                    : request.status === "approved" ? "It will be here once it's out and downloaded" : null;
    const remove = () => decide.mutate({kind: "remove", request});
    return (
        <View className="flex-row gap-3 px-4 py-2">
            <View className="w-14 rounded-small overflow-hidden bg-content2" style={{aspectRatio: 2 / 3}}>
                {request.poster ? <Image source={{uri: tmdbArt(request.poster)}} className="w-full h-full"/> : null}
            </View>
            <View className="flex-1 justify-center gap-1">
                <Text className="text-foreground text-sm font-medium" numberOfLines={1}
                      onPress={() => router.push({pathname: "/tmdb/[type]/[id]", params: {type: request.mediaType, id: String(request.tmdbId)}})}>
                    {request.title}{request.year ? ` (${request.year})` : ""}
                </Text>
                <Text className="text-xs" style={{color: status.color}}>{status.text}</Text>
                {story ? <Text className="text-default-500 text-xs" numberOfLines={2}>{story}</Text> : null}
                {request.reason ? <Text className="text-default-500 text-xs" numberOfLines={3}>"{request.reason}"</Text> : null}
                {manage && request.status === "pending" ? (
                    <View className="flex-row gap-2 pt-1">
                        <Button size="sm" color="primary" icon="mdi:check" isLoading={busy("approve")} isDisabled={decide.isPending}
                                onPress={() => decide.mutate({kind: "approve", request})}>Approve</Button>
                        <Button size="sm" variant="flat" color="danger" icon="mdi:close" isDisabled={decide.isPending} onPress={() => onDeny?.(request)}>Deny</Button>
                    </View>
                ) : null}
                {manage && request.status !== "pending" && request.status !== "adding" ? (
                    <View className="flex-row pt-1">
                        <Button size="sm" variant="light" icon="mdi:delete-outline" isLoading={busy("remove")}
                                onPress={() => Alert.alert(`Remove the request for ${request.title}?`, "It leaves the list. The title stays wherever it was added.",
                                    [{text: "Cancel", style: "cancel"}, {text: "Remove", style: "destructive", onPress: remove}])}>Remove from list</Button>
                    </View>
                ) : null}
                {!manage && request.status === "pending" ? (
                    <View className="flex-row pt-1">
                        <Button size="sm" variant="flat" isLoading={busy("remove")}
                                onPress={() => Alert.alert(`Take back your request for ${request.title}?`, "It leaves the list and won't be added.",
                                    [{text: "Keep it", style: "cancel"}, {text: "Take back", style: "destructive", onPress: remove}])}>Take back</Button>
                    </View>
                ) : null}
            </View>
        </View>
    );
}

const QUEUES = [{key: "pending", title: "Waiting"}, {key: "approved", title: "Approved"}, {key: "available", title: "Arrived"}, {key: "denied", title: "Denied"}];
const NOTHING: Record<string, string> = {
    pending: "Nothing waits for approval.", approved: "No approved titles are on their way.",
    available: "No requested titles have arrived yet.", denied: "Nothing was denied.",
};

/** Everyone's requests in one state, for people who may approve them. */
function Queue({status}: { status: string }) {
    const [denying, setDenying] = useState<TitleRequest | null>(null);
    const list = useInfiniteQuery({
        queryKey: ["requests", "list", status],
        queryFn: ({pageParam}) => requestsApi.list(status, pageParam),
        initialPageParam: 0,
        getNextPageParam: (last, all) => all.length * last.pageSize < last.total ? all.length : undefined,
    });
    const items = list.data?.pages.flatMap(p => p.items) ?? [];
    return (
        <>
            {items.map(r => <RequestRow key={r.id} request={r} manage onDeny={setDenying}/>)}
            {list.hasNextPage ? <View className="px-4 pt-2"><Button variant="flat" isLoading={list.isFetchingNextPage} onPress={() => void list.fetchNextPage()}>Show more</Button></View> : null}
            {!items.length && !list.isLoading ? <Empty icon={<Icon icon="mdi:check-all" size={40} color={colors.default[400]}/>} title={NOTHING[status] ?? "Nothing here"}/> : null}
            {denying ? <DenySheet request={denying} onClose={() => setDenying(null)}/> : null}
        </>
    );
}

/** How many more titles you may request, when there is a limit. */
function Allowance() {
    const can = useCan();
    // The server answers only people who may request
    const {data: quota} = useQuery({queryKey: ["requests", "quota"], queryFn: requestsApi.quota, enabled: can("arr.request")});
    if (!quota?.days) return null;
    const lines = ([["movies", quota.movies], ["shows", quota.shows]] as const)
        .filter(([, a]) => a)
        .map(([what, a]) => `${Math.max(0, a!.limit - a!.used)} of ${a!.limit} ${what} left`);
    if (!lines.length) return null;
    return <Text className="text-default-500 text-xs px-4">{lines.join(" · ")} for these {quota.days} days.</Text>;
}

export default function Requests() {
    const can = useCan();
    const user = useUser();
    const qc = useQueryClient();
    const manage = can("requests.manage");
    const [tab, setTab] = useState("discover");
    const [refreshing, setRefreshing] = useState(false);
    const mine = useQuery({queryKey: ["requests", "mine"], queryFn: requestsApi.mine, enabled: !user.isGuest});
    const summary = useQuery({queryKey: ["requests", "summary"], queryFn: requestsApi.summary, enabled: manage});
    const [queue, setQueue] = useState("pending");

    const tabs = [
        {key: "discover", title: "Discover"},
        {key: "mine", title: "Yours"},
        ...(manage ? [{key: "approve", title: summary.data?.pending ? `To approve (${summary.data.pending})` : "To approve"}] : []),
    ];
    const refresh = async () => {
        setRefreshing(true);
        await qc.invalidateQueries({queryKey: tab === "discover" ? ["discover"] : ["requests"]});
        setRefreshing(false);
    };

    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <Header title="Requests"/>
            <View className="px-4 pb-3">
                <Tabs tabs={tabs} selected={tab} onChange={setTab}/>
            </View>
            <ScrollView contentContainerClassName="pb-10 gap-2"
                        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary.DEFAULT}
                                                        colors={[colors.primary.DEFAULT]} progressBackgroundColor={colors.content1}/>}>
                {tab === "discover" ? (
                    <>
                        <DiscoverRow title="Trending" path="/discover/trending"/>
                        <DiscoverRow title="Coming soon" path="/discover/upcoming"/>
                        <DiscoverRow title="Just released" path="/discover/recent"/>
                        <GenreRows/>
                        <Text className="text-default-500 text-xs px-4">Only titles that aren't in your libraries. Search finds anything else.</Text>
                    </>
                ) : null}
                {tab === "mine" ? <Allowance/> : null}
                {tab === "mine" ? (
                    mine.data?.length ? mine.data.map(r => <RequestRow key={r.id} request={r}/>)
                        : mine.isLoading ? null : <Empty icon={<Icon icon="mdi:movie-open-plus" size={40} color={colors.default[400]}/>}
                                                         title="No requests yet" text="Find a movie or show in Discover or Search, then tap Request."/>
                ) : null}
                {tab === "approve" ? (
                    <>
                        <View className="px-4 pb-1">
                            <Tabs tabs={QUEUES} selected={queue} onChange={setQueue}/>
                        </View>
                        <Queue key={queue} status={queue}/>
                    </>
                ) : null}
            </ScrollView>
        </SafeAreaView>
    );
}
