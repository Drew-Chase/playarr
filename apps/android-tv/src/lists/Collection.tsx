// A collection, as on the web's collection page: its backdrop and summary,
// how many titles over which years, Play (the first title not yet watched,
// as on the phone) and Shuffle, then its titles as a poster grid that
// scrolls under the header. Play is focused first; with nothing to play,
// the first title is. Editing, settings and deleting are in the ⋮ menu,
// which comes with the item menu in a later phase.
import {View} from "react-native";
import {type PlexCollection, type PlexMediaItem, useCollectionItems, useMetadata} from "@playarr/core";
import {tv} from "@playarr/theme";
import {art, useCan} from "@playarr/app-native";
import {Empty} from "../Page";
import {collectionItem, useItemMenu} from "../menu";
import {DetailsHeader, Failed, type HeaderAction, PlexPoster, PosterGrid, useTvNav} from "../ui";
import {count, playable} from "./parts";

type CollectionMeta = PlexCollection & { summary?: string };

/** "1999–2008", or one year. */
function years(c: CollectionMeta | undefined) {
    if (!c?.minYear || !c.maxYear) return undefined;
    return c.minYear === c.maxYear ? String(c.minYear) : `${c.minYear}–${c.maxYear}`;
}

export function CollectionScreen({id, title: given}: { id: string; title?: string }) {
    const nav = useTvNav();
    const menu = useItemMenu();
    const can = useCan();
    const {data: meta, isLoading, error, refetch} = useMetadata(id);
    const {data: items, isLoading: itemsLoading, error: itemsError, refetch: refetchItems} = useCollectionItems(id);
    const collection = meta as unknown as CollectionMeta | undefined;
    const smart = collection?.smart === true || collection?.smart === "1";
    const list = items ?? [];
    const queue = list.filter(playable);

    if ((error && !collection) || (itemsError && !items)) {
        return (
            <View className="flex-1 bg-background">
                <Failed title="Can't load this collection" error={error ?? itemsError} onRetry={() => {
                    void refetch();
                    void refetchItems();
                }}/>
            </View>
        );
    }

    const play = (item: PlexMediaItem | undefined) => item && nav.play(item);
    const actions: HeaderAction[] = queue.length ? [
        {key: "play", label: "Play", icon: "mdi:play", onPress: () => play(queue.find(i => !i.viewCount) ?? queue[0])},
        {key: "shuffle", label: "Shuffle", icon: "mdi:shuffle-variant", onPress: () => play(queue[Math.floor(Math.random() * queue.length)])},
    ] : [];
    const icons: HeaderAction[] = can("collections.manage") || can("metadata.edit")
        ? [{key: "more", label: "More", icon: "mdi:dots-vertical", onPress: () => menu.item(meta ?? collectionItem({ratingKey: id, title: given ?? ""}), {onPage: true})}]
        : [];
    const loading = isLoading || itemsLoading;
    const header = (
        <View style={{marginHorizontal: -tv.safe.horizontal, marginTop: -tv.rowPadding, paddingBottom: tv.gap.row}}>
            <DetailsHeader loading={loading}
                           eyebrow={[smart ? "Smart collection" : "Collection", collection?.librarySectionTitle].filter(Boolean).join(" · ")}
                           title={collection?.title ?? given ?? "Collection"}
                           meta={[items ? count(list.length, "title") : undefined, years(collection)].filter((m): m is string => !!m)}
                           summary={collection?.summary}
                           backdrop={art(collection?.art || collection?.thumb, 1280, 720)}
                           actions={actions} icons={icons}/>
        </View>
    );

    return (
        <View className="flex-1 bg-background">
            <PosterGrid data={loading ? [] : list} keyOf={i => i.ratingKey} header={header} safeTop={tv.safe.vertical}
                        // Nothing to focus in the header: start on the first title
                        initialFocusIndex={!loading && !actions.length && !icons.length && list.length ? 0 : undefined}
                        empty={loading ? undefined : (
                            <Empty icon="mdi:folder-outline" title="Nothing in this collection"
                                   text={smart ? "No titles match its rules right now." : "Add titles to it from their menu."}/>
                        )}
                        renderItem={({item, width, focusRef, preferredFocus}) => (
                            <PlexPoster item={item} width={width} ref={focusRef} hasTVPreferredFocus={preferredFocus}/>
                        )}/>
        </View>
    );
}
