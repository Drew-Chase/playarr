// Requests on the TV, opened from the account menu: the phone's Requests
// screen at ten-foot sizes. Tabs along the top: Discover (what's trending,
// coming or just out that Plex doesn't have, a poster each, which opens the
// title's page with its Request button), Yours (where your requests stand,
// with Take back while one waits, and how many more you may ask for) and,
// for people with requests.manage, To approve: everyone's requests filtered
// by state (Waiting, Approved, Arrived, Denied), with Approve and Deny on the
// waiting ones and Remove from list on the rest. It opens on To approve when
// something waits for the person, else on Yours; that tab has focus, and
// Down goes into its list.
import {useState} from "react";
import {Text, View} from "react-native";
import {useRouter} from "expo-router";
import {tv} from "@playarr/theme";
import {Button} from "@playarr/ui-native";
import {
    REQUEST_QUEUE_EMPTY, REQUEST_QUEUES, type RequestableTitle, useCan, useMyRequests, useRequestableGenres, useRequestableTitles,
    useRequestAllowance, useRequestQueue, useRequestSummary,
} from "@playarr/app-native";
import {Empty, Page, textStyle} from "../Page";
import {SeasonChips} from "../details/parts";
import {Failed, Loading, Shelf, TabStrip, TmdbPoster} from "../ui";
import {RequestList} from "./RequestList";

type Tab = "discover" | "mine" | "approve";

/** A row of TMDB titles Plex doesn't have; a poster opens the title's page. */
function TitleShelf({title, items, loading}: { title: string; items: RequestableTitle[]; loading?: boolean }) {
    return (
        <Shelf title={title} items={items} loading={loading} keyOf={({item, type}) => `${type}${item.id}`}
               renderItem={({item, type}) => <TmdbPoster item={item} type={type}/>}/>
    );
}

function DiscoverShelf({title, path}: { title: string; path: string }) {
    const {items, isLoading} = useRequestableTitles(path);
    return <TitleShelf title={title} items={items} loading={isLoading}/>;
}

function Discover() {
    const genres = useRequestableGenres();
    return (
        <View style={{gap: tv.gap.row}}>
            <DiscoverShelf title="Trending" path="/discover/trending"/>
            <DiscoverShelf title="Coming soon" path="/discover/upcoming"/>
            <DiscoverShelf title="Just released" path="/discover/recent"/>
            {genres.rows.map(g => <TitleShelf key={g.id} title={g.title} items={g.items}/>)}
            <Text className="text-default-500" style={[textStyle("meta"), {paddingHorizontal: tv.safe.horizontal}]}>
                Only titles that aren't in your libraries. Search finds anything else.
            </Text>
        </View>
    );
}

function Mine() {
    const router = useRouter();
    const mine = useMyRequests();
    if (mine.isLoading) return <Loading/>;
    if (mine.error) return <Failed title="Your requests didn't load" error={mine.error} onRetry={() => void mine.refetch()}/>;
    if (!mine.data?.length) {
        return (
            <Empty icon="mdi:movie-open-plus" title="No requests yet" text="Find a movie or show in Discover or Search, then press Request.">
                <Button color="primary" icon="mdi:magnify" onPress={() => router.navigate("/search")}>Search</Button>
            </Empty>
        );
    }
    return <RequestList requests={mine.data}/>;
}

/** Everyone's requests in one state, a page at a time. */
function Queue({status}: { status: string }) {
    const list = useRequestQueue(status);
    if (list.isLoading) return <Loading/>;
    if (list.error) return <Failed title="The requests didn't load" error={list.error} onRetry={() => void list.refetch()}/>;
    if (!list.items.length) return <Empty icon="mdi:check-all" title={REQUEST_QUEUE_EMPTY[status] ?? "Nothing here"}/>;
    return (
        <View style={{gap: 12}}>
            <RequestList requests={list.items} manage/>
            {list.hasNextPage ? (
                <View className="flex-row" style={{paddingHorizontal: tv.safe.horizontal}}>
                    <Button variant="flat" icon="mdi:chevron-down" isLoading={list.isFetchingNextPage} onPress={() => void list.fetchNextPage()}>
                        Show more
                    </Button>
                </View>
            ) : null}
        </View>
    );
}

function Approve() {
    const [queue, setQueue] = useState("pending");
    return (
        <View style={{gap: 8}}>
            <SeasonChips options={REQUEST_QUEUES.map(q => ({key: q.key, label: q.title}))} selected={queue} onSelect={setQueue}/>
            <Queue key={queue} status={queue}/>
        </View>
    );
}

export function RequestsScreen() {
    const can = useCan();
    const manage = can("requests.manage");
    const summary = useRequestSummary(manage);
    const allowance = useRequestAllowance();
    // The top bar asked already, so the count is usually known when the screen opens
    const [tab, setTab] = useState<Tab>(() => manage && summary.data?.pending ? "approve" : "mine");
    const tabs = [
        {key: "discover", title: "Discover"},
        {key: "mine", title: "Yours"},
        ...manage ? [{key: "approve", title: summary.data?.pending ? `To approve (${summary.data.pending})` : "To approve"}] : [],
    ];

    return (
        <Page title={manage ? "Requests" : "My requests"}>
            {allowance ? (
                <Text className="text-default-500" style={[textStyle("meta"), {paddingHorizontal: tv.safe.horizontal, marginTop: -8, paddingBottom: 12}]}>
                    {allowance}
                </Text>
            ) : null}
            <View style={{gap: 16}}>
                <TabStrip tabs={tabs} selected={tab} onChange={k => setTab(k as Tab)} focusSelected/>
                {tab === "discover" ? <Discover/> : tab === "mine" ? <Mine/> : <Approve/>}
            </View>
        </Page>
    );
}
