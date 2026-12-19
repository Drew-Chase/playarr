// The panels and dialogs that edit a playlist or a collection on the TV, as
// the web's Playlist and Collection pages do: a playlist's name and
// description; what can be done with one of its items (play from it, move it
// up or down with the D-pad, to the top or the bottom, take it out); a
// collection's actions (edit details, settings, rules, taking titles out,
// delete) and its settings. Choices are radio cards in a side panel, and
// what destroys something asks first with Cancel focused.
import {useState} from "react";
import {Image, Text, View} from "react-native";
import {type CollectionSettings, type PlexMediaItem} from "@playarr/core";
import {colors, radius} from "@playarr/theme";
import {Button, Dialog, Icon, SidePanel} from "@playarr/ui-native";
import {
    art, COLLECTION_MODES, COLLECTION_PROMOTIONS, COLLECTION_SORTS, subtitleOf, useCollectionEdits, useCollectionSettings, usePlaylistEdits,
} from "@playarr/app-native";
import {textStyle} from "../Page";
import {useRemote} from "../tv";
import {ChoicePanel, ChoiceRow, Note, Row, TextDialog, ToggleRow} from "../server/kit";
import {Group} from "../library/ui";

/* Unsaved edits ─────────────────────────────────────────────────────────── */

/**
 * Closing an editor (Back, Cancel, a tap outside) with unsaved changes asks
 * first, with Keep editing focused. `close` is the editor's onClose; draw
 * `dialog` after the editor so it sits above it. Saving closes it directly.
 */
export function useDiscardGuard(dirty: boolean, onClose: () => void) {
    const [asking, setAsking] = useState(false);
    const close = () => dirty ? setAsking(true) : onClose();
    const dialog = (
        <Dialog isOpen={asking} onClose={() => setAsking(false)} title="Discard your changes?" message="Nothing you changed here has been saved."
                actions={[
                    {label: "Keep editing", onPress: () => setAsking(false), focusFirst: true},
                    {label: "Discard", primary: true, danger: true, onPress: () => {
                        setAsking(false);
                        onClose();
                    }},
                ]}/>
    );
    return {close, dialog};
}

/* A playlist's name and description ─────────────────────────────────────── */

export function EditPlaylistPanel({playlist, onClose}: { playlist: { ratingKey: string; title: string; summary?: string }; onClose: () => void }) {
    const {edit} = usePlaylistEdits();
    const [title, setTitle] = useState(playlist.title);
    const [summary, setSummary] = useState(playlist.summary ?? "");
    const [typing, setTyping] = useState<"title" | "summary" | null>(null);
    const changes = {
        ...title.trim() !== playlist.title ? {title: title.trim()} : {},
        ...summary !== (playlist.summary ?? "") ? {summary} : {},
    };
    const changed = Object.keys(changes).length > 0;
    const guard = useDiscardGuard(changed, onClose);
    return (
        <>
            <SidePanel isOpen onClose={guard.close} title="Edit playlist"
                       actions={<>
                           <Button variant="flat" onPress={guard.close}>Cancel</Button>
                           <Button color="primary" isDisabled={!changed || !title.trim()} isLoading={edit.isPending}
                                   onPress={() => changed && edit.mutate({id: playlist.ratingKey, changes}, {onSuccess: onClose})}>Save</Button>
                       </>}>
                <Row label="Name" icon="mdi:form-textbox" value={title} hasTVPreferredFocus onPress={() => setTyping("title")}/>
                <Row label="Description" icon="mdi:text" detail={summary || "What's this playlist for?"} onPress={() => setTyping("summary")}/>
            </SidePanel>
            {typing === "title" ? (
                <TextDialog title="Name" value={title} maxLength={200} canBeEmpty={false}
                            onDone={v => {
                                setTitle(v);
                                setTyping(null);
                            }} onClose={() => setTyping(null)}/>
            ) : typing === "summary" ? (
                <TextDialog title="Description" value={summary} maxLength={2000}
                            onDone={v => {
                                setSummary(v);
                                setTyping(null);
                            }} onClose={() => setTyping(null)}/>
            ) : null}
            {guard.dialog}
        </>
    );
}

/* One item of a playlist ────────────────────────────────────────────────── */

/** "Show · S1 · E4" or a movie's year, for a playlist item's line. */
export function itemLine(item: PlexMediaItem) {
    return item.type === "episode"
        ? `${item.grandparentTitle ?? ""} · S${item.parentIndex ?? 0} · E${item.index ?? 0}`
        : subtitleOf(item) ?? (item.year ? String(item.year) : "");
}

/**
 * What can be done with one item of a playlist, in a side panel: play the
 * playlist from it and open its page, and with `canEdit` move it or take it out.
 */
export function PlaylistItemPanel({item, index, total, canEdit = true, onPlayFrom, onOpen, onMove, onMoveTo, onRemove, onClose}: {
    item: PlexMediaItem;
    index: number;
    total: number;
    /** Offer moving and removing (a playlist that isn't smart, not the guest). */
    canEdit?: boolean;
    onPlayFrom: () => void;
    onOpen: () => void;
    /** Pick it up and move it with Up and Down. */
    onMove: () => void;
    onMoveTo: (to: number) => void;
    onRemove: () => void;
    onClose: () => void;
}) {
    const run = (go: () => void) => () => {
        onClose();
        go();
    };
    const title = item.type === "episode" ? `${item.grandparentTitle ?? ""} · ${item.title}` : item.title;
    return (
        <SidePanel isOpen onClose={onClose} title={title}>
            <Text className="text-default-500 px-3" style={textStyle("meta")} numberOfLines={1}>
                {`${index + 1} of ${total.toLocaleString()}${itemLine(item) ? ` · ${itemLine(item)}` : ""}`}
            </Text>
            <Row label="Play from here" icon="mdi:play" chevron={false} hasTVPreferredFocus onPress={run(onPlayFrom)}/>
            <Row label="Open its page" icon="mdi:information-outline" chevron={false} onPress={run(onOpen)}/>
            {canEdit && total > 1 ? (
                <>
                    <Group title="Order"/>
                    <Row label="Move" icon="mdi:swap-vertical" detail="Up and Down move it, OK puts it there" chevron={false} onPress={run(onMove)}/>
                    {index > 0 ? <Row label="Move to top" icon="mdi:arrow-collapse-up" chevron={false} onPress={run(() => onMoveTo(0))}/> : null}
                    {index < total - 1 ? <Row label="Move to bottom" icon="mdi:arrow-collapse-down" chevron={false} onPress={run(() => onMoveTo(total - 1))}/> : null}
                </>
            ) : null}
            {canEdit ? (
                <>
                    <Group title="Playlist"/>
                    <Row label="Remove from playlist" icon="mdi:playlist-remove" danger chevron={false} detail="The title stays in your library"
                         onPress={run(onRemove)}/>
                </>
            ) : null}
        </SidePanel>
    );
}

/** Rows of the move dialog above and below the one moving. */
const AROUND = 2;
/** A move dialog row: a line of body and one of meta. Five of them keep the dialog inside 540 dp. */
const MOVE_ROW = 48;

/** A row of the move dialog: one item of the playlist, the moving one marked. */
function MoveLine({item, place, moving}: { item: PlexMediaItem; place: number; moving: boolean }) {
    const still = item.type === "episode" ? item.thumb : item.art || item.thumb;
    return (
        <View className="flex-row items-center gap-3 px-3 rounded-medium"
              style={{height: MOVE_ROW, backgroundColor: moving ? colors.primary.DEFAULT + "26" : "transparent", borderWidth: moving ? 2 : 0,
                  borderColor: colors.primary.DEFAULT}}>
            <Text className="text-right font-semibold" style={[textStyle("body"), {width: 40, color: moving ? colors.primary.DEFAULT : colors.default[500]}]}>
                {place}
            </Text>
            <View className="bg-content3 overflow-hidden" style={{width: 64, height: 36, borderRadius: radius.small}}>
                {still ? <Image source={art(still, 128, 72)} style={{width: "100%", height: "100%"}}/> : null}
            </View>
            <View className="flex-1">
                <Text numberOfLines={1} style={[textStyle("body"), {color: moving ? colors.foreground : colors.default[600], fontWeight: moving ? "600" : "400"}]}>
                    {item.type === "episode" ? item.grandparentTitle ?? item.title : item.title}
                </Text>
                {itemLine(item) ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>
                    {item.type === "episode" ? `${item.title} · S${item.parentIndex ?? 0} · E${item.index ?? 0}` : itemLine(item)}
                </Text> : null}
            </View>
            {moving ? <Icon icon="mdi:swap-vertical" size={22} color={colors.primary.DEFAULT}/> : null}
        </View>
    );
}

/**
 * Moving one item: the list around it, with the item where it would go. Up
 * and Down move it a place, OK (on Put it here, the only focus stop, so the
 * arrows have nowhere else to go) saves it there, Back leaves it where it was.
 */
export function MoveDialog({list, item, onPlace, onClose}: {
    list: PlexMediaItem[];
    item: PlexMediaItem;
    /** Put it at this index of the list. */
    onPlace: (to: number) => void;
    onClose: () => void;
}) {
    const from = list.indexOf(item);
    const [to, setTo] = useState(Math.max(0, from));
    const rest = list.filter(i => i !== item);
    const order = [...rest.slice(0, to), item, ...rest.slice(to)];
    const start = Math.max(0, Math.min(to - AROUND, order.length - (AROUND * 2 + 1)));
    const shown = order.slice(start, start + AROUND * 2 + 1);
    useRemote({
        up: () => setTo(t => Math.max(0, t - 1)),
        down: () => setTo(t => Math.min(list.length - 1, t + 1)),
    });
    return (
        // The button's label stays the same: Dialog keys its buttons by label, and a new one would drop focus
        <Dialog isOpen onClose={onClose} title={`Move to ${to + 1} of ${list.length.toLocaleString()}`}
                message="Up and Down move it, OK puts it there, Back leaves it."
                actions={[{label: "Put it here", icon: "mdi:check", primary: true, onPress: () => {
                    onClose();
                    if (to !== from) onPlace(to);
                }}]}>
            <View className="gap-1">
                {shown.map((i, n) => <MoveLine key={i.playlistItemID ?? `${i.ratingKey}-${n}`} item={i} place={start + n + 1} moving={i === item}/>)}
            </View>
        </Dialog>
    );
}

/* A collection ──────────────────────────────────────────────────────────── */

/** The collection page's ⋮: what this person may do with it. */
export function CollectionActionsPanel({canEdit, canManage, smart, onEdit, onArtwork, onSettings, onRules, onRemoveTitles, onDelete, onClose}: {
    canEdit: boolean;
    canManage: boolean;
    smart: boolean;
    onEdit: () => void;
    onArtwork: () => void;
    onSettings: () => void;
    onRules: () => void;
    onRemoveTitles: () => void;
    onDelete: () => void;
    onClose: () => void;
}) {
    const run = (go: () => void) => () => {
        onClose();
        go();
    };
    return (
        <SidePanel isOpen onClose={onClose} title="Collection">
            {canEdit ? <Row label="Edit details" icon="mdi:pencil-outline" detail="Title, sort title and summary" hasTVPreferredFocus onPress={run(onEdit)}/> : null}
            {canEdit ? <Row label="Change artwork" icon="mdi:image-edit-outline" detail="On your phone" onPress={run(onArtwork)}/> : null}
            {canManage ? <Row label="Settings" icon="mdi:tune-variant" detail="How the library shows it, sort and features" hasTVPreferredFocus={!canEdit}
                              onPress={run(onSettings)}/> : null}
            {canManage && smart ? <Row label="Edit rules" icon="mdi:filter-cog-outline" onPress={run(onRules)}/> : null}
            {canManage && !smart ? <Row label="Remove titles" icon="mdi:folder-remove-outline" detail="Take titles out of it" onPress={run(onRemoveTitles)}/> : null}
            {canManage ? <Row label="Delete collection" icon="mdi:trash-can-outline" danger chevron={false} onPress={run(onDelete)}/> : null}
        </SidePanel>
    );
}

/** Taking titles out of a (not smart) collection: OK on one takes it out at once. */
export function RemoveTitlesPanel({id, sectionId, items, onClose}: { id: string; sectionId?: string; items: PlexMediaItem[]; onClose: () => void }) {
    const {removeItem} = useCollectionEdits();
    /** The row focus moves to once the one taken out is gone (its row unmounting would drop focus). */
    const [next, setNext] = useState<string | null>(null);
    const take = (item: PlexMediaItem, i: number) => {
        if (removeItem.isPending) return;
        setNext((items[i + 1] ?? items[i - 1])?.ratingKey ?? null);
        removeItem.mutate({id, sectionId, ratingKey: item.ratingKey, title: item.title});
    };
    return (
        <SidePanel isOpen onClose={onClose} title="Remove titles" actions={<Button color="primary" hasTVPreferredFocus={!items.length} onPress={onClose}>Done</Button>}>
            <Note>OK takes a title out of the collection. It stays in the library.</Note>
            {items.length ? items.map((item, i) => (
                <Row key={item.ratingKey} label={item.title} detail={subtitleOf(item)} icon="mdi:minus-circle-outline" chevron={false}
                     hasTVPreferredFocus={next ? next === item.ratingKey : i === 0}
                     value={removeItem.isPending && removeItem.variables?.ratingKey === item.ratingKey ? "Removing…" : undefined}
                     onPress={() => take(item, i)}/>
            )) : <Note>Nothing left in this collection.</Note>}
        </SidePanel>
    );
}

/** How the library shows the collection, how its titles are sorted, and where Plex features it. */
export function CollectionSettingsPanel({id, onClose}: { id: string; onClose: () => void }) {
    const {data, isLoading, isError, save} = useCollectionSettings(id, onClose);
    const [draft, setDraft] = useState<CollectionSettings | null>(null);
    const shown = draft ?? data ?? {};
    const changed = !!data && !!draft && JSON.stringify(draft) !== JSON.stringify(data);
    const set = (next: CollectionSettings) => setDraft({...shown, ...next});
    const [picking, setPicking] = useState(false);
    const mode = COLLECTION_MODES.find(m => m.value === (shown.collectionMode ?? -1));
    const guard = useDiscardGuard(changed, onClose);
    return (
        <>
            <SidePanel isOpen onClose={guard.close} title="Collection settings"
                       actions={<>
                           <Button variant="flat" onPress={guard.close}>Cancel</Button>
                           <Button color="primary" isDisabled={!changed} isLoading={save.isPending} onPress={() => changed && draft && save.mutate(draft)}>Save</Button>
                       </>}>
                {isLoading ? <Note>Reading the settings from Plex…</Note> : isError ? <Note tone="danger">Couldn't read this collection's settings from Plex.</Note> : (
                    <>
                        {/* A plain row that opens the radio cards, so focus can start on it (ChoiceRow takes none) */}
                        <Row label="In the library" icon="mdi:eye-outline" hasTVPreferredFocus value={mode?.label} detail={mode?.detail} onPress={() => setPicking(true)}/>
                        <ChoiceRow label="Sort titles by" icon="mdi:sort" value={shown.collectionSort ?? 0}
                                   detail={shown.collectionSort === 2 ? "Custom order is set on the web or in Plex" : undefined}
                                   options={COLLECTION_SORTS.map(s => ({value: s.value, label: s.label}))} onChange={v => set({collectionSort: v})}/>
                        <Group title="Features"/>
                        {COLLECTION_PROMOTIONS.map(p => (
                            <ToggleRow key={p.key} label={p.label} detail={p.detail} value={!!shown[p.key]} onChange={on => set({[p.key]: on})}/>
                        ))}
                    </>
                )}
                {picking ? (
                    <ChoicePanel isOpen title="In the library" value={shown.collectionMode ?? -1} onClose={() => setPicking(false)}
                                 options={COLLECTION_MODES.map(m => ({value: m.value, label: m.label, detail: m.detail}))}
                                 onPick={v => set({collectionMode: v})}/>
                ) : null}
            </SidePanel>
            {guard.dialog}
        </>
    );
}
