// The whole watchlist as a poster grid, as on the web's Watchlist page: All,
// Ready to watch (in Plex) or Not in Plex, chosen by moving along the tabs
// above the grid, and, for people who may request, the switch that requests
// what Plex lacks as it is saved. What's in Plex opens its page; what isn't
// opens its TMDB page, where it can be requested. Holding OK is the item
// menu, which comes in a later phase.
import {useState} from "react";
import {View} from "react-native";
import {useRouter} from "expo-router";
import {usePreferences, useSavePreference, type WatchlistEntry} from "@playarr/core";
import {Button, PosterCard, toast} from "@playarr/ui-native";
import {entryImage, entrySubtitle, progressOf, useCan, useUser, useWatchlist} from "@playarr/app-native";
import {Empty} from "../Page";
import {entryTarget, WithMenu} from "../menu";
import {Failed, Loading, PosterGrid, TabStrip, useTvNav} from "../ui";
import {count, ListFrame} from "./parts";

const FILTERS = [
    {key: "all", title: "All"},
    {key: "ready", title: "Ready to watch"},
    {key: "missing", title: "Not in Plex"},
] as const;

type Filter = typeof FILTERS[number]["key"];

/** Whether Plex has an entry. */
const inPlex = (e: WatchlistEntry) => !!(e.plex || e.ratingKey);

/** Request what Plex lacks as it is saved: a switch drawn as a button, since a TV has no switches to flick. */
function AutoRequest() {
    const can = useCan();
    const {watchlist, isLoading} = usePreferences();
    const save = useSavePreference("watchlist", e => toast.error(`Could not save: ${e.message}`));
    if (!can("arr.request") || isLoading) return null;
    const on = watchlist.autoRequest;
    return (
        <Button size="lg" variant="flat" color={on ? "primary" : "default"} icon={on ? "mdi:toggle-switch" : "mdi:toggle-switch-off-outline"}
                accessibilityLabel={`Request missing titles when saved: ${on ? "on" : "off"}`}
                onPress={() => save.mutate({autoRequest: !on})}>
            {on ? "Request missing: on" : "Request missing: off"}
        </Button>
    );
}

export function WatchlistScreen() {
    const user = useUser();
    const nav = useTvNav();
    const router = useRouter();
    const {data, isLoading, error, refetch} = useWatchlist();
    const [show, setShow] = useState<Filter>("all");
    const saved = data ?? [];
    const list = saved.filter(e => show === "all" || (show === "ready") === inPlex(e));

    if (user.isGuest) {
        return (
            <ListFrame title="Watchlist" icon="mdi:bookmark">
                <Empty icon="mdi:bookmark-off-outline" title="Guests don't have a watchlist" text="Sign in with your own Plex account to keep one.">
                    <Button size="lg" variant="flat" icon="mdi:arrow-left" hasTVPreferredFocus onPress={() => router.back()}>Back</Button>
                </Empty>
            </ListFrame>
        );
    }

    return (
        <ListFrame title="Watchlist" icon="mdi:bookmark" count={data ? count(saved.length, "title") : undefined} actions={<AutoRequest/>}>
            {isLoading ? <Loading/> : error ? <Failed title="Your watchlist didn't load" error={error} onRetry={() => void refetch()}/> : !saved.length ? (
                <Empty icon="mdi:bookmark-plus-outline" title="Nothing saved yet"
                       text="Use the bookmark on a movie or show to keep it here, even when Plex doesn't have it yet.">
                    <Button size="lg" color="primary" icon="mdi:magnify" hasTVPreferredFocus onPress={() => router.navigate("/search")}>
                        Find something to watch
                    </Button>
                </Empty>
            ) : (
                <View className="flex-1" style={{paddingTop: 12}}>
                    <TabStrip tabs={[...FILTERS]} selected={show} onChange={k => setShow(k as Filter)}/>
                    <View className="flex-1">
                        <PosterGrid data={list} keyOf={e => String(e.id)} restoreKey="watchlist" autoFocus
                                    empty={
                                        <Empty icon="mdi:bookmark-check-outline"
                                               title={show === "ready" ? "Nothing on your watchlist is in Plex yet" : "Everything on your watchlist is in Plex"}/>
                                    }
                                    renderItem={({item: e, width, focusRef, preferredFocus}) => (
                                        <WithMenu target={entryTarget(e)}>{menu => (
                                        <PosterCard ref={focusRef} hasTVPreferredFocus={preferredFocus} width={width}
                                                    title={e.title} subtitle={entrySubtitle(e)} image={entryImage(e)}
                                                    // What Plex has shows its progress and watched mark, as the web's cards do
                                                    progress={e.plex ? progressOf(e.plex) : undefined}
                                                    watched={!!e.plex?.viewCount && !e.plex.viewOffset}
                                                    onPress={() => nav.entry(e)} {...menu}/>
                                        )}</WithMenu>
                                    )}/>
                    </View>
                </View>
            )}
        </ListFrame>
    );
}

