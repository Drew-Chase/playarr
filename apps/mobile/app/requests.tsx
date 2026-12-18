// Requests: what's trending or coming that you could ask for, where your own
// requests stand, and, for people who manage them, the ones waiting for a yes.
// The logic is shared with the TV (@playarr/app-native's requests.ts).
import {useState} from "react";
import {Alert, Image, RefreshControl, ScrollView, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {Header} from "../src/Header";
import {useQueryClient} from "@tanstack/react-query";
import type {TitleRequest} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, HubRow, Icon, Input, PosterCard, Sheet, Tabs} from "@playarr/ui-native";
import {
    REQUEST_QUEUE_EMPTY, REQUEST_QUEUES, type RequestableTitle, type RequestDecision, requestState, requestStory, tmdbArt, useCan,
    useDecideRequest, useMyRequests, useRequestableGenres, useRequestableTitles, useRequestAllowance, useRequestQueue, useRequestSummary,
} from "@playarr/app-native";
import {Empty} from "../src/Page";

/** A row of TMDB titles that aren't in a library yet. */
function TitleRow({title, items}: { title: string; items: RequestableTitle[] }) {
    const router = useRouter();
    if (!items.length) return null;
    return (
        <HubRow title={title} items={items} keyOf={({item, type}) => `${type}${item.id}`}
                renderItem={({item, type}) => (
                    <PosterCard title={item.title ?? item.name ?? ""} subtitle={(item.release_date || item.first_air_date || "").slice(0, 4)}
                                image={tmdbArt(item.poster_path)}
                                onPress={() => router.push({pathname: "/tmdb/[type]/[id]", params: {type, id: String(item.id)}})}/>
                )}/>
    );
}

function DiscoverRow({title, path}: { title: string; path: string }) {
    const {items} = useRequestableTitles(path);
    return <TitleRow title={title} items={items}/>;
}

/** Popular movies in a few genres, one row each, as on the web's Home. */
function GenreRows() {
    const {rows} = useRequestableGenres();
    return <>{rows.map(g => <TitleRow key={g.id} title={g.title} items={g.items}/>)}</>;
}

/** Say why a request is denied; the person who asked sees it. */
function DenySheet({request, onClose}: { request: TitleRequest; onClose: () => void }) {
    const decide = useDecideRequest(onClose);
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
    const decide = useDecideRequest();
    const status = requestState(request.status);
    const busy = (kind: RequestDecision["kind"]) => decide.isPending && decide.variables.kind === kind;
    const story = requestStory(request, manage);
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

/** Everyone's requests in one state, for people who may approve them. */
function Queue({status}: { status: string }) {
    const [denying, setDenying] = useState<TitleRequest | null>(null);
    const list = useRequestQueue(status);
    const items = list.items;
    return (
        <>
            {items.map(r => <RequestRow key={r.id} request={r} manage onDeny={setDenying}/>)}
            {list.hasNextPage ? <View className="px-4 pt-2"><Button variant="flat" isLoading={list.isFetchingNextPage} onPress={() => void list.fetchNextPage()}>Show more</Button></View> : null}
            {!items.length && !list.isLoading ? <Empty icon={<Icon icon="mdi:check-all" size={40} color={colors.default[400]}/>} title={REQUEST_QUEUE_EMPTY[status] ?? "Nothing here"}/> : null}
            {denying ? <DenySheet request={denying} onClose={() => setDenying(null)}/> : null}
        </>
    );
}

/** How many more titles you may request, when there is a limit. */
function Allowance() {
    const line = useRequestAllowance();
    return line ? <Text className="text-default-500 text-xs px-4">{line}</Text> : null;
}

export default function Requests() {
    const can = useCan();
    const qc = useQueryClient();
    const manage = can("requests.manage");
    const [tab, setTab] = useState("discover");
    const [refreshing, setRefreshing] = useState(false);
    const mine = useMyRequests();
    const summary = useRequestSummary(manage);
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
                            <Tabs tabs={REQUEST_QUEUES} selected={queue} onChange={setQueue}/>
                        </View>
                        <Queue key={queue} status={queue}/>
                    </>
                ) : null}
            </ScrollView>
        </SafeAreaView>
    );
}
