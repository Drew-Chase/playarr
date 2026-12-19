// What the library's Select mode does with the titles picked, the TV's
// version of the web's SelectionBar: add them to a playlist or a collection
// (a new one is named with the on-screen keyboard), and under More mark them
// watched or unwatched, refresh or analyze them, or merge them into one
// title. Each is a side panel; merging asks first with Cancel focused. The
// actions themselves are @playarr/app-native's (librarySelection.ts).
import {useState} from "react";
import type {PlexMediaItem} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Dialog, SidePanel} from "@playarr/ui-native";
import {plural, subtitleOf, useAddToCollection, useAddToPlaylist, useMergeItems, useSelectionActions} from "@playarr/app-native";
import {Note, TextDialog} from "../server/kit";
import {Group, Row} from "./ui";

/** "Alien" for one title, "12 titles" for more. */
const describe = (items: PlexMediaItem[]) => items.length === 1 ? items[0].title : plural(items.length, "title");

/** The selected titles into one of the person's playlists, or a new one. */
export function SelectionPlaylistPanel({items, onClose}: { items: PlexMediaItem[]; onClose: () => void }) {
    const {lists, isLoading, add} = useAddToPlaylist(items, onClose);
    const [naming, setNaming] = useState(false);
    const busy = (id?: string) => add.isPending && add.variables?.id === id;
    return (
        <>
            <SidePanel isOpen onClose={onClose} title="Add to playlist">
                <Note>{describe(items)}</Note>
                <Row icon="mdi:plus" iconColor={colors.primary.DEFAULT} title="New playlist" detail={busy(undefined) ? "Creating…" : undefined}
                     hasTVPreferredFocus onPress={() => !add.isPending && setNaming(true)}/>
                {isLoading ? <Note>Loading your playlists…</Note> : lists.length ? <Group title="Your playlists"/> : null}
                {lists.map(p => (
                    <Row key={p.ratingKey} icon="mdi:playlist-play" title={p.title}
                         detail={busy(p.ratingKey) ? "Adding…" : p.leafCount != null ? plural(p.leafCount, "item") : undefined}
                         onPress={() => !add.isPending && add.mutate({id: p.ratingKey, title: p.title})}/>
                ))}
            </SidePanel>
            {naming ? (
                <TextDialog title="Name the playlist" value="" maxLength={200} canBeEmpty={false} doneLabel="Create"
                            onDone={name => {
                                setNaming(false);
                                add.mutate({title: name});
                            }} onClose={() => setNaming(false)}/>
            ) : null}
        </>
    );
}

/** The selected movies or shows into a collection of their library, or a new one. */
export function SelectionCollectionPanel({items, sectionId, onClose}: { items: PlexMediaItem[]; sectionId: string; onClose: () => void }) {
    const {lists, isLoading, add} = useAddToCollection(items, sectionId, onClose);
    const [naming, setNaming] = useState(false);
    const busy = (id?: string) => add.isPending && add.variables?.id === id;
    return (
        <>
            <SidePanel isOpen onClose={onClose} title="Add to collection">
                <Note>{describe(items)}</Note>
                <Row icon="mdi:plus" iconColor={colors.primary.DEFAULT} title="New collection" detail={busy(undefined) ? "Creating…" : undefined}
                     hasTVPreferredFocus onPress={() => !add.isPending && setNaming(true)}/>
                {isLoading ? <Note>Loading the collections…</Note> : lists.length ? <Group title="Collections in this library"/> : null}
                {lists.map(c => (
                    <Row key={c.ratingKey} icon="mdi:folder-multiple-image" title={c.title}
                         detail={busy(c.ratingKey) ? "Adding…" : c.childCount != null ? plural(c.childCount, "title") : undefined}
                         onPress={() => !add.isPending && add.mutate({id: c.ratingKey, title: c.title})}/>
                ))}
            </SidePanel>
            {naming ? (
                <TextDialog title="Name the collection" value="" maxLength={200} canBeEmpty={false} doneLabel="Create"
                            onDone={name => {
                                setNaming(false);
                                add.mutate({title: name});
                            }} onClose={() => setNaming(false)}/>
            ) : null}
        </>
    );
}

/** Merge the selected titles into one: pick the one whose details and artwork stay, then confirm. */
function MergePanel({items, onDone, onClose}: { items: PlexMediaItem[]; onDone: () => void; onClose: () => void }) {
    const merge = useMergeItems(items, onDone);
    const [keep, setKeep] = useState<PlexMediaItem | null>(null);
    return (
        <>
            <SidePanel isOpen onClose={onClose} title="Merge">
                <Note>{`The ${items.length} titles become versions of one. Pick the one whose details and artwork stay.`}</Note>
                {items.map((item, i) => (
                    <Row key={item.ratingKey} icon="mdi:call-merge" title={item.title} detail={subtitleOf(item)} hasTVPreferredFocus={i === 0}
                         onPress={() => setKeep(item)}/>
                ))}
            </SidePanel>
            <Dialog isOpen={!!keep} onClose={() => setKeep(null)} title={`Merge into "${keep?.title ?? ""}"?`}
                    message={`${plural(items.length - 1, "other title")} become versions of it. Split it again from its Versions to undo.`}
                    actions={[
                        {label: "Cancel", onPress: () => setKeep(null), focusFirst: true},
                        {label: "Merge", primary: true, isLoading: merge.isPending, onPress: () => keep && !merge.isPending && merge.mutate(keep)},
                    ]}/>
        </>
    );
}

/** More for the selected titles: watch state, and Plex's refresh, analyze and merge for people who may edit metadata. */
export function SelectionMorePanel({items, onExit, onClose}: {
    items: PlexMediaItem[];
    /** Leave Select mode (after a merge, the titles picked are gone). */
    onExit: () => void;
    onClose: () => void;
}) {
    const actions = useSelectionActions(items);
    const [merging, setMerging] = useState(false);
    const run = (go: () => Promise<void>) => () => {
        onClose();
        void go();
    };
    if (merging) {
        return <MergePanel items={items} onClose={onClose} onDone={() => {
            onClose();
            onExit();
        }}/>;
    }
    return (
        <SidePanel isOpen onClose={onClose} title={describe(items)}>
            <Group title="Your watch status"/>
            <Row icon="mdi:eye-check-outline" title="Mark as watched" hasTVPreferredFocus onPress={run(actions.markWatched)}/>
            <Row icon="mdi:eye-off-outline" title="Mark as unwatched" onPress={run(actions.markUnwatched)}/>
            {actions.canEdit ? (
                <>
                    <Group title="Plex"/>
                    <Row icon="mdi:database-refresh-outline" title="Refresh metadata" detail="Fetch details and artwork again" onPress={run(actions.refresh)}/>
                    <Row icon="mdi:chart-timeline-variant" title="Analyze" detail="Read the files' streams and bitrate" onPress={run(actions.analyze)}/>
                    <Row icon="mdi:call-merge" title="Merge" disabled={!actions.mergeable}
                         detail={actions.mergeable ? "Make them versions of one title" : "Pick two to 51 of the same kind, from one library"}
                         onPress={() => actions.mergeable && setMerging(true)}/>
                </>
            ) : null}
        </SidePanel>
    );
}
