// A collection, as on the web's collection page: its backdrop and summary,
// how many titles over which years, Play (the first title not yet watched,
// as on the phone) and Shuffle, both through the play queue, then its titles
// as a poster grid that scrolls under the header. Play is focused first;
// with nothing to play, the first title is. The ⋮ button, for people who may
// edit metadata or manage collections, opens what the web's ⋮ offers: Edit
// details, Change artwork (on the phone, by QR code), Settings, Edit rules
// for a smart one, Remove titles for one that isn't, and Delete (asks first,
// then goes back).
import {useState} from "react";
import {View} from "react-native";
import {useRouter} from "expo-router";
import {type PlexCollection, type PlexMediaItem, useCollectionItems, useMetadata} from "@playarr/core";
import {tv} from "@playarr/theme";
import {Dialog} from "@playarr/ui-native";
import {art, smartExisting, useCan, useCollectionEdits} from "@playarr/app-native";
import {Empty} from "../Page";
import {collectionItem, useItemMenu} from "../menu";
import {DetailsHeader, Failed, type HeaderAction, PlexPoster, PosterGrid} from "../ui";
import {EditOnPhoneDialog} from "../server/kit";
import {count, playable, usePlayList} from "./parts";
import {CollectionActionsPanel, CollectionSettingsPanel, RemoveTitlesPanel} from "./edit";
import {SmartListPanel} from "./SmartListPanel";

type CollectionMeta = PlexCollection & { summary?: string };

type Open = "actions" | "artwork" | "settings" | "rules" | "remove" | "delete" | null;

/** "1999–2008", or one year. */
function years(c: CollectionMeta | undefined) {
    if (!c?.minYear || !c.maxYear) return undefined;
    return c.minYear === c.maxYear ? String(c.minYear) : `${c.minYear}–${c.maxYear}`;
}

export function CollectionScreen({id, title: given}: { id: string; title?: string }) {
    const menu = useItemMenu();
    const can = useCan();
    const router = useRouter();
    const playList = usePlayList();
    const {data: meta, isLoading, error, refetch} = useMetadata(id);
    const {data: items, isLoading: itemsLoading, error: itemsError, refetch: refetchItems} = useCollectionItems(id);
    const {remove} = useCollectionEdits();
    const [open, setOpen] = useState<Open>(null);
    const collection = meta as unknown as CollectionMeta | undefined;
    const smart = collection?.smart === true || collection?.smart === "1";
    const sectionId = collection?.librarySectionID != null ? String(collection.librarySectionID) : undefined;
    const canManage = can("collections.manage");
    const canEdit = can("metadata.edit");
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

    const title = collection?.title ?? given ?? "Collection";
    const playFrom = (first: PlexMediaItem | undefined) => first && playList(queue, {start: Math.max(0, queue.indexOf(first))});
    const actions: HeaderAction[] = queue.length ? [
        {key: "play", label: "Play", icon: "mdi:play", onPress: () => playFrom(queue.find(i => !i.viewCount) ?? queue[0])},
        {key: "shuffle", label: "Shuffle", icon: "mdi:shuffle-variant", onPress: () => playList(queue, {shuffle: true})},
    ] : [];
    const icons: HeaderAction[] = (canManage || canEdit) && collection
        ? [{key: "more", label: "More", icon: "mdi:dots-vertical", onPress: () => setOpen("actions")}]
        : [];
    const loading = isLoading || itemsLoading;
    const header = (
        <View style={{marginHorizontal: -tv.safe.horizontal, marginTop: -tv.rowPadding, paddingBottom: tv.gap.row}}>
            <DetailsHeader loading={loading}
                           eyebrow={[smart ? "Smart collection" : "Collection", collection?.librarySectionTitle].filter(Boolean).join(" · ")}
                           title={title}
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
                                   text={smart ? "No titles match its rules right now." : "Add titles to it from their menu, under Collections."}/>
                        )}
                        renderItem={({item, width, focusRef, preferredFocus}) => (
                            <PlexPoster item={item} width={width} ref={focusRef} hasTVPreferredFocus={preferredFocus}/>
                        )}/>

            {open === "actions" ? (
                <CollectionActionsPanel canEdit={canEdit} canManage={canManage} smart={smart} onClose={() => setOpen(null)}
                                        onEdit={() => menu.dialog(meta ?? collectionItem({ratingKey: id, title}), "edit")}
                                        onArtwork={() => setOpen("artwork")} onSettings={() => setOpen("settings")} onRules={() => setOpen("rules")}
                                        onRemoveTitles={() => setOpen("remove")} onDelete={() => setOpen("delete")}/>
            ) : null}
            <EditOnPhoneDialog isOpen={open === "artwork"} onClose={() => setOpen(null)} title="Change artwork" path={`/collection/${id}`}
                               what="the artwork (under ⋯, Change artwork)"/>
            {open === "settings" ? <CollectionSettingsPanel id={id} onClose={() => setOpen(null)}/> : null}
            {open === "rules" && collection ? (
                <SmartListPanel kind="collection" sectionId={sectionId} existing={smartExisting(collection)} onClose={() => setOpen(null)}/>
            ) : null}
            {open === "remove" ? <RemoveTitlesPanel id={id} sectionId={sectionId} items={list} onClose={() => setOpen(null)}/> : null}
            <Dialog isOpen={open === "delete"} onClose={() => setOpen(null)} title={`Delete "${title}"?`}
                    message="The collection goes for everyone who uses this library. Its movies and shows stay."
                    actions={[
                        {label: "Cancel", onPress: () => setOpen(null), focusFirst: true},
                        {
                            label: "Delete collection", primary: true, danger: true, isLoading: remove.isPending,
                            onPress: () => !remove.isPending && remove.mutate({id, sectionId}, {
                                onSuccess: () => {
                                    setOpen(null);
                                    router.back();
                                },
                            }),
                        },
                    ]}/>
        </View>
    );
}
