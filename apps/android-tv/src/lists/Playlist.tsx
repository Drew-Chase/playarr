// A playlist, as on the web's playlist page: its artwork behind the title,
// how many items and how long, Play all and Shuffle (focused first: Play
// all), then the items in order as numbered rows. OK on a row opens the
// title's page; holding it is the item menu, where moving and removing items
// will be (a later phase, as is editing the name and rules). Delete asks
// first and goes back once the playlist is gone. A long playlist (a smart
// one can hold a whole library) draws its rows a page at a time, with Show
// more at the end, so the TV never lays out thousands of rows at once.
import {useState} from "react";
import {View} from "react-native";
import {useRouter} from "expo-router";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {plexApi, usePlaylistItems, usePlaylistMetadata} from "@playarr/core";
import {tv} from "@playarr/theme";
import {Button, Dialog, toast} from "@playarr/ui-native";
import {art, formatDuration, useUser} from "@playarr/app-native";
import {Empty, Page} from "../Page";
import {FocusRow} from "../tv";
import {comingLater, DetailsHeader, Failed, type HeaderAction, LATER, PlexListRow, useTvNav} from "../ui";
import {count, playable, playList} from "./parts";

/** Rows drawn at first, and added by each Show more. */
const ROWS_PAGE = 100;

function useDeletePlaylist(id: string, onDeleted: () => void) {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: () => plexApi.deletePlaylist(id),
        onSuccess: () => {
            // The playlist's own queries are left to expire: removing them while this
            // screen still observes them refetches the deleted playlist (a 404) on the next render
            void qc.invalidateQueries({queryKey: ["plex", "playlists"]});
            toast.success("Playlist deleted");
            onDeleted();
        },
        onError: (e: Error) => toast.error(`Could not delete the playlist: ${e.message}`),
    });
}

export function PlaylistScreen({id, title: given}: { id: string; title?: string }) {
    const user = useUser();
    const nav = useTvNav();
    const router = useRouter();
    const {data: playlist, isLoading: metaLoading, error: metaError, refetch: refetchMeta} = usePlaylistMetadata(id);
    const {data: items, isLoading: itemsLoading, error: itemsError, refetch: refetchItems} = usePlaylistItems(id);
    const [deleting, setDeleting] = useState(false);
    const [shown, setShown] = useState(ROWS_PAGE);
    const remove = useDeletePlaylist(id, () => {
        setDeleting(false);
        router.back();
    });

    const list = items ?? [];
    const total = list.reduce((sum, i) => sum + (i.duration || 0), 0);
    const loading = metaLoading || itemsLoading;
    const error = metaError ?? itemsError;
    const title = playlist?.title ?? given ?? "Playlist";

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

    const actions: HeaderAction[] = list.some(playable) ? [
        {key: "play", label: "Play all", icon: "mdi:play", onPress: () => playList(nav, list)},
        {key: "shuffle", label: "Shuffle", icon: "mdi:shuffle-variant", onPress: () => playList(nav, list, true)},
    ] : [];
    const icons: HeaderAction[] = user.isGuest ? [] : [
        {key: "edit", label: playlist?.smart ? "Edit rules" : "Edit", icon: playlist?.smart ? "mdi:filter-cog-outline" : "mdi:pencil", onPress: () => comingLater(LATER.edit)},
        {key: "delete", label: "Delete playlist", icon: "mdi:trash-can-outline", onPress: () => setDeleting(true)},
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
                    <FocusRow style={{paddingHorizontal: tv.safe.horizontal - 8, gap: 4}}>
                        {list.slice(0, shown).map((item, i) => (
                            <PlexListRow key={item.playlistItemID ?? `${item.ratingKey}-${i}`} item={item} index={i + 1} showEyebrow
                                         onPress={() => nav.item(item)}/>
                        ))}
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
            <Dialog isOpen={deleting} onClose={() => setDeleting(false)} title={`Delete "${title}"?`}
                    message="The playlist is removed from Plex for good. The movies and episodes in it stay in your library."
                    actions={[
                        {label: "Cancel", onPress: () => setDeleting(false), focusFirst: true},
                        {label: "Delete playlist", onPress: () => remove.mutate(), primary: true, danger: true, isLoading: remove.isPending},
                    ]}/>
        </Page>
    );
}
