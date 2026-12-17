// Requests: what's trending or coming that you could ask for, where your own
// requests stand, and, for people who manage them, the ones waiting for a yes.
import {useState} from "react";
import {Image, RefreshControl, ScrollView, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {Header} from "../src/Header";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {api, type DiscoverResults, requestsApi, type TitleRequest, type TmdbGenreGroup, type TmdbItem, usePlexTmdbIndex} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, HubRow, Icon, PosterCard, Tabs, toast} from "@playarr/ui-native";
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

function RequestRow({request, manage}: { request: TitleRequest; manage?: boolean }) {
    const router = useRouter();
    const qc = useQueryClient();
    const done = (text: string) => () => {
        toast.success(text);
        return qc.invalidateQueries({queryKey: ["requests"]});
    };
    const approve = useMutation({mutationFn: () => requestsApi.approve(request.id), onSuccess: done(`Approved "${request.title}"`), onError: (e: Error) => toast.error(e.message)});
    const deny = useMutation({mutationFn: () => requestsApi.deny(request.id, ""), onSuccess: done(`Denied "${request.title}"`), onError: (e: Error) => toast.error(e.message)});
    const status = STATUS[request.status] ?? {text: request.status, color: colors.default[500]};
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
                <Text className="text-xs" style={{color: status.color}}>
                    {status.text}{manage && request.user ? ` · ${request.user.title}` : ""}
                </Text>
                {request.status === "denied" && request.reason ? <Text className="text-default-500 text-xs" numberOfLines={2}>{request.reason}</Text> : null}
                {manage && request.status === "pending" ? (
                    <View className="flex-row gap-2 pt-1">
                        <Button size="sm" color="primary" icon="mdi:check" isLoading={approve.isPending} onPress={() => approve.mutate()}>Approve</Button>
                        <Button size="sm" variant="flat" color="danger" icon="mdi:close" isLoading={deny.isPending} onPress={() => deny.mutate()}>Deny</Button>
                    </View>
                ) : null}
            </View>
        </View>
    );
}

export default function Requests() {
    const can = useCan();
    const user = useUser();
    const qc = useQueryClient();
    const manage = can("requests.manage");
    const [tab, setTab] = useState("discover");
    const [refreshing, setRefreshing] = useState(false);
    const mine = useQuery({queryKey: ["requests", "mine"], queryFn: requestsApi.mine, enabled: !user.isGuest});
    const pending = useQuery({queryKey: ["requests", "list", "pending"], queryFn: () => requestsApi.list("pending", 1), enabled: manage});

    const tabs = [
        {key: "discover", title: "Discover"},
        {key: "mine", title: "Yours"},
        ...(manage ? [{key: "approve", title: pending.data?.total ? `To approve (${pending.data.total})` : "To approve"}] : []),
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
                {tab === "mine" ? (
                    mine.data?.length ? mine.data.map(r => <RequestRow key={r.id} request={r}/>)
                        : mine.isLoading ? null : <Empty icon={<Icon icon="mdi:movie-open-plus" size={40} color={colors.default[400]}/>}
                                                         title="No requests yet" text="Find a movie or show in Discover or Search, then tap Request."/>
                ) : null}
                {tab === "approve" ? (
                    pending.data?.items.length ? pending.data.items.map(r => <RequestRow key={r.id} request={r} manage/>)
                        : pending.isLoading ? null : <Empty icon={<Icon icon="mdi:check-all" size={40} color={colors.default[400]}/>} title="Nothing waiting"/>
                ) : null}
            </ScrollView>
        </SafeAreaView>
    );
}
