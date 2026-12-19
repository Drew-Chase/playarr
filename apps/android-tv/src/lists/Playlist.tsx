// A playlist, as on the web's playlist page: its artwork behind the title,
// how many items and how long, Play all and Shuffle (focused first: Play
// all), then the items in order as numbered rows. OK on a row opens the
// title's page (in a playlist that can't be edited, a panel with Play from
// here and Open its page, the web's play-from-a-row); holding it is the item
// menu. People who aren't the guest
// can edit it from the round buttons: Edit (name and description), Edit
// rules for a smart one, Edit items for one that isn't, and Delete (asks
// first, then goes back). While editing items, OK on a row opens what can be
// done with it: play from it, move it (Up and Down, then OK), to the top or
// the bottom, or take it out; Back stops editing. A long playlist (a smart
// one can hold a whole library) draws its rows a page at a time, with Show
// more at the end, so the TV never lays out thousands of rows at once.
import {useState} from "react";
import {Text, View} from "react-native";
import {useIsFocused, useRouter} from "expo-router";
import {type PlexMediaItem, usePlaylistItems, usePlaylistMetadata} from "@playarr/core";
import {tv} from "@playarr/theme";
import {Button, Dialog} from "@playarr/ui-native";
import {art, formatDuration, movePlaylistOrder, smartExisting, usePlaylistEdits, useUser} from "@playarr/app-native";
import {Empty, Page, textStyle} from "../Page";
import {FocusRow, useBackHandler} from "../tv";
import {DetailsHeader, Failed, type HeaderAction, PlexListRow, useTvNav} from "../ui";
import {count, playable, usePlayList} from "./parts";
import {EditPlaylistPanel, MoveDialog, PlaylistItemPanel} from "./edit";
import {SmartListPanel} from "./SmartListPanel";

/** Rows drawn at first, and added by each Show more. */
const ROWS_PAGE = 100;

type Open = "edit" | "rules" | "delete" | null;

/** A row's key: its place in the playlist, which stays as it moves. */
const rowKey = (item: PlexMediaItem, i: number) => item.playlistItemID != null ? `p${item.playlistItemID}` : `${item.ratingKey}-${i}`;

export function PlaylistScreen({id, title: given}: { id: string; title?: string }) {
    const user = useUser();
    const nav = useTvNav();
    const router = useRouter();
    const play = usePlayList();
    const {data: playlist, isLoading: metaLoading, error: metaError, refetch: refetchMeta} = usePlaylistMetadata(id);
    const {data: items, isLoading: itemsLoading, error: itemsError, refetch: refetchItems} = usePlaylistItems(id);
    const {remove, removeItem, move} = usePlaylistEdits();
    const [open, setOpen] = useState<Open>(null);
    const [shown, setShown] = useState(ROWS_PAGE);
    const [editing, setEditing] = useState(false);
    /** The row whose actions are open, and the one being moved. */
    const [acting, setActing] = useState<PlexMediaItem | null>(null);
    const [moving, setMoving] = useState<PlexMediaItem | null>(null);
    /** The row to put focus on after it moved, or after the one focused was taken out. */
    const [focusKey, setFocusKey] = useState<string | null>(null);

    const list = items ?? [];
    const total = list.reduce((sum, i) => sum + (i.duration || 0), 0);
    const loading = metaLoading || itemsLoading;
    const error = metaError ?? itemsError;
    const title = playlist?.title ?? given ?? "Playlist";
    const canEdit = !user.isGuest && !!playlist && !playlist.smart;

    // Back stops editing items before it leaves the page (only while this screen is in front)
    const inFront = useIsFocused();
    useBackHandler(() => {
        setEditing(false);
        return true;
    }, inFront && editing && list.length > 0);

    // Either half failing leaves nothing true to show (no items would read as an empty playlist)
    if ((metaError && !playlist) || (itemsError && !items)) {
        return (
            <Page bleed>
                <View style={{height: tv.safe.vertical * 3}}/>
                <Failed title="Can't load this playlist" error={error} onRetry={() => {
                    void refetchMeta();
                    void refetchItems();
                }}/>
            </Page>
        );
    }

    /** The list's own copy of a row picked earlier (a refetch replaces the objects). */
    const current = (item: PlexMediaItem) => list.find(i => i.playlistItemID === item.playlistItemID) ?? item;
    const moveTo = (item: PlexMediaItem, to: number) => {
        if (item.playlistItemID == null) return;
        const {order, after} = movePlaylistOrder(list, item, to);
        move.mutate({id, playlistItemId: item.playlistItemID, after, order});
        // A row moved past what is drawn brings the rows down to it
        if (to >= shown) setShown(Math.ceil((to + 1) / ROWS_PAGE) * ROWS_PAGE);
        setFocusKey(rowKey(item, to));
    };
    const takeOut = (item: PlexMediaItem) => {
        if (item.playlistItemID == null) return;
        const at = list.indexOf(current(item));
        const next = list[at + 1] ?? list[at - 1];
        setFocusKey(next ? rowKey(next, list.indexOf(next)) : null);
        removeItem.mutate({id, playlistItemId: item.playlistItemID, title: item.title});
    };

    const actions: HeaderAction[] = list.some(playable) ? [
        {key: "play", label: "Play all", icon: "mdi:play", onPress: () => play(list)},
        {key: "shuffle", label: "Shuffle", icon: "mdi:shuffle-variant", onPress: () => play(list, {shuffle: true})},
    ] : [];
    const icons: HeaderAction[] = user.isGuest || !playlist ? [] : [
        {key: "edit", label: "Edit name and description", icon: "mdi:pencil", onPress: () => setOpen("edit")},
        ...playlist.smart ? [{key: "rules", label: "Edit rules", icon: "mdi:filter-cog-outline", onPress: () => setOpen("rules")}] : [],
        ...canEdit && list.length ? [{
            key: "items", label: editing ? "Stop editing items" : "Edit items", icon: "mdi:playlist-edit", active: editing,
            onPress: () => setEditing(e => !e),
        }] : [],
        {key: "delete", label: "Delete playlist", icon: "mdi:trash-can-outline", onPress: () => setOpen("delete")},
    ];

    return (
        <Page bleed>
            <DetailsHeader loading={loading} eyebrow={playlist?.smart ? "Smart playlist" : "Playlist"} title={title}
                           meta={[count(list.length, "item"), total ? formatDuration(total) : undefined].filter((m): m is string => !!m)}
                           summary={playlist?.summary}
                           backdrop={art(playlist?.composite || playlist?.thumb, 1280, 720)}
                           actions={actions} icons={icons}/>
            {loading ? null : list.length ? (
                <>
                    {editing ? (
                        <Text className="text-primary" style={[textStyle("meta"), {paddingHorizontal: tv.safe.horizontal, paddingBottom: 8}]}>
                            Editing items: OK on one to move it or take it out. Back stops editing.
                        </Text>
                    ) : null}
                    <FocusRow style={{paddingHorizontal: tv.safe.horizontal - 8, gap: 4}}>
                        {list.slice(0, shown).map((item, i) => {
                            const key = rowKey(item, i);
                            return (
                                <PlexListRow key={key} item={item} index={i + 1} showEyebrow hasTVPreferredFocus={focusKey === key}
                                             onFocus={() => focusKey && setFocusKey(null)}
                                             onPress={() => (editing && item.playlistItemID != null) || !canEdit ? setActing(item) : nav.item(item)}/>
                            );
                        })}
                    </FocusRow>
                    {list.length > shown ? (
                        <View className="items-start" style={{paddingHorizontal: tv.safe.horizontal, paddingTop: 12}}>
                            <Button size="lg" variant="flat" icon="mdi:chevron-down" onPress={() => setShown(n => n + ROWS_PAGE)}>
                                {`Show more (${(list.length - shown).toLocaleString()} left)`}
                            </Button>
                        </View>
                    ) : null}
                </>
            ) : (
                <View style={{paddingHorizontal: tv.safe.horizontal}}>
                    <Empty icon="mdi:playlist-plus" title="This playlist is empty"
                           text={playlist?.smart ? "No titles match its rules right now." : "Use Add to playlist on any movie or episode to add it here."}/>
                </View>
            )}

            {acting ? (
                <PlaylistItemPanel item={acting} index={Math.max(0, list.indexOf(current(acting)))} total={list.length} onClose={() => setActing(null)}
                                   canEdit={editing && canEdit && acting.playlistItemID != null}
                                   onPlayFrom={() => play(list, {start: Math.max(0, list.indexOf(current(acting)))})}
                                   onOpen={() => nav.item(acting)}
                                   onMove={() => setMoving(acting)}
                                   onMoveTo={to => moveTo(acting, to)}
                                   onRemove={() => takeOut(acting)}/>
            ) : null}
            {moving && list.includes(current(moving)) ? (
                <MoveDialog list={list} item={current(moving)} onClose={() => setMoving(null)} onPlace={to => moveTo(moving, to)}/>
            ) : null}
            {open === "edit" && playlist ? <EditPlaylistPanel playlist={playlist} onClose={() => setOpen(null)}/> : null}
            {open === "rules" && playlist ? (
                <SmartListPanel kind="playlist" existing={smartExisting(playlist)} onClose={() => setOpen(null)}/>
            ) : null}
            <Dialog isOpen={open === "delete"} onClose={() => setOpen(null)} title={`Delete "${title}"?`}
                    message="The playlist is removed from Plex for good. The movies and episodes in it stay in your library."
                    actions={[
                        {label: "Cancel", onPress: () => setOpen(null), focusFirst: true},
                        {
                            label: "Delete playlist", primary: true, danger: true, isLoading: remove.isPending,
                            onPress: () => !remove.isPending && remove.mutate(id, {
                                onSuccess: () => {
                                    setOpen(null);
                                    router.back();
                                },
                            }),
                        },
                    ]}/>
        </Page>
    );
}
