// Playlists as a grid of 16:9 cards, as on the web's Playlists page: each
// card is the playlist's artwork (Plex's composite of its titles), its name,
// and smart or not with its length. OK opens it. New smart playlist (not for
// the shared guest account) opens the rules editor in a side panel.
import {type ReactElement, useState} from "react";
import {View} from "react-native";
import {type PlexPlaylist, usePlaylists} from "@playarr/core";
import {Button, LandscapeCard} from "@playarr/ui-native";
import {art, formatDuration, useUser} from "@playarr/app-native";
import {Empty} from "../Page";
import {Failed, Loading, PosterGrid, useTvNav} from "../ui";
import {count, ListFrame} from "./parts";
import {SmartListPanel} from "./SmartListPanel";

/** "Smart · 12 items · 5 h 3 min". */
export function playlistLine(p: PlexPlaylist) {
    return [p.smart ? "Smart" : null, p.leafCount !== undefined ? count(p.leafCount, "item") : null, p.duration ? formatDuration(p.duration) : null]
        .filter(Boolean).join(" · ");
}

/** Only video playlists: Playarr is movies and shows. */
export const videoPlaylists = (list: PlexPlaylist[] | undefined) => (list ?? []).filter(p => !p.playlistType || p.playlistType === "video");

/** A grid of playlists; `restoreKey` names it for focus memory. Also for a library's Playlists tab. */
export function PlaylistGrid({playlists, restoreKey, autoFocus, header, empty}: {
    playlists: PlexPlaylist[];
    restoreKey: string;
    autoFocus?: boolean;
    header?: ReactElement;
    empty?: ReactElement;
}) {
    const nav = useTvNav();
    return (
        <PosterGrid data={playlists} keyOf={p => p.ratingKey} columns={4} restoreKey={restoreKey} autoFocus={autoFocus} header={header} empty={empty}
                    renderItem={({item: p, width, focusRef, preferredFocus}) => (
                        <LandscapeCard ref={focusRef} hasTVPreferredFocus={preferredFocus} width={width}
                                       title={p.title} subtitle={playlistLine(p)}
                                       image={art(p.composite || p.thumb, 528, 297)}
                                       onPress={() => nav.playlist(p.ratingKey, p.title)}/>
                    )}/>
    );
}

export function PlaylistsScreen() {
    const user = useUser();
    const {data, isLoading, error, refetch} = usePlaylists();
    const list = videoPlaylists(data);
    const [making, setMaking] = useState(false);
    return (
        <ListFrame title="Playlists" icon="mdi:playlist-play" count={data ? count(list.length, "playlist") : undefined}
                   actions={user.isGuest ? undefined : (
                       // With no playlists to focus, the screen starts here
                       <Button size="lg" variant="flat" color="primary" icon="mdi:auto-fix" hasTVPreferredFocus={!!data && !list.length}
                               onPress={() => setMaking(true)}>
                           New smart playlist
                       </Button>
                   )}>
            {isLoading ? <Loading/> : error ? <Failed title="Can't load playlists" error={error} onRetry={() => void refetch()}/> : (
                <View className="flex-1" style={{paddingTop: 8}}>
                    <PlaylistGrid playlists={list} restoreKey="playlists" autoFocus
                                  empty={<Empty icon="mdi:playlist-plus" title="No playlists"
                                                text={user.isGuest ? "The shared guest account can't keep playlists." : "Add titles to a playlist from their menu, or make a smart playlist that fills itself from rules."}/>}/>
                </View>
            )}
            {making ? <SmartListPanel kind="playlist" onClose={() => setMaking(false)}/> : null}
        </ListFrame>
    );
}
