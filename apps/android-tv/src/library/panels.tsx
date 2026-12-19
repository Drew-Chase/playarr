// The library grid's side panels, the TV's versions of the phone's sheets
// (apps/mobile/src/library/grid.tsx and views.tsx): Sort, Show (watch state,
// and shows, seasons or episodes) and Views (open, save, pin and delete saved
// views, which the web and the phone share), and New smart playlist or
// collection from the current filters (the grid opens the rules editor).
import {useState} from "react";
import {type LibraryView, type SavedView, type SmartItemType, usePreferences, useSavePreference} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Dialog, focusFill, Icon, SidePanel, toast, useOnFill} from "@playarr/ui-native";
import {type LibrarySort, sortValue, WATCH_FILTERS} from "@playarr/app-native";
import {Check, Choice, Group, Row, TypeDialog} from "./ui";

/** The open view's check: green, or dark on its focused row's light fill. */
function CheckMark() {
    return <Icon icon="mdi:check" color={useOnFill() ? focusFill.ink : colors.primary.DEFAULT}/>;
}

/** Sort by a field, and which way. Choosing a field closes the panel; the direction stays open to flip back. */
export function SortPanel({sorts, sort, onChange, onShuffle, onClose}: {
    sorts: LibrarySort[];
    sort: string;
    onChange: (sort: string) => void;
    /** Random order: ask Plex for a new shuffle. */
    onShuffle: () => void;
    onClose: () => void;
}) {
    const [key, dir = "asc"] = sort.split(":");
    const random = key === "random";
    return (
        <SidePanel isOpen onClose={onClose} title="Sort by">
            {random ? (
                <Row icon="mdi:shuffle-variant" title="Shuffle again" onPress={() => {
                    onShuffle();
                    onClose();
                }}/>
            ) : (
                <>
                    <Group title="Order"/>
                    <Choice title="Ascending" on={dir === "asc"} onPress={() => dir !== "asc" && onChange(`${key}:asc`)}/>
                    <Choice title="Descending" on={dir === "desc"} onPress={() => dir !== "desc" && onChange(`${key}:desc`)}/>
                </>
            )}
            <Group title="Sort by"/>
            {sorts.map(s => (
                <Choice key={s.key} title={s.title} on={s.key === key} hasTVPreferredFocus={s.key === key}
                        onPress={() => {
                            if (s.key !== key) onChange(sortValue(s));
                            onClose();
                        }}/>
            ))}
        </SidePanel>
    );
}

/** The watch state, and for shows whether the grid lists shows, seasons or episodes. */
export function ShowPanel({view, watchable, types, onChange, onClose}: {
    view: LibraryView;
    watchable: boolean;
    types: { key: SmartItemType; label: string }[];
    onChange: (next: Partial<LibraryView>) => void;
    onClose: () => void;
}) {
    const watch = view.watch ?? "all";
    const pick = (next: Partial<LibraryView>) => {
        onChange(next);
        onClose();
    };
    return (
        <SidePanel isOpen onClose={onClose} title="Show">
            {watchable ? <Group title="Watch state"/> : null}
            {watchable ? WATCH_FILTERS.map(w => (
                <Choice key={w.key} title={w.title} on={watch === w.key} hasTVPreferredFocus={watch === w.key}
                        onPress={() => watch === w.key ? onClose() : pick({watch: w.key === "all" ? undefined : w.key})}/>
            )) : null}
            {types.length > 1 ? (
                <>
                    <Group title="List"/>
                    {types.map(t => (
                        <Choice key={t.key} title={t.label} on={view.itemType === t.key} hasTVPreferredFocus={!watchable && view.itemType === t.key}
                                detail={t.key !== view.itemType && view.rules.length ? "Clears the filters" : undefined}
                                // Other kinds of item have other filters and sorts, as on the web
                                onPress={() => view.itemType === t.key ? onClose() : pick({itemType: t.key, rules: [], matchAny: false, sort: undefined})}/>
                    ))}
                </>
            ) : null}
        </SidePanel>
    );
}

/** A new view's id, as the web and the phone make them. */
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/**
 * Saved views of this library: open one, save the current view under a name
 * (typed with the on-screen keyboard), pin or unpin it, delete it.
 */
export function ViewsPanel({sectionId, query, filtered, canPlaylist, canCollection, onOpen, onNewSmart, onClose}: {
    sectionId: string;
    /** The current view's query string ("" for the plain library). */
    query: string;
    filtered: boolean;
    canPlaylist: boolean;
    canCollection: boolean;
    onOpen: (query: string) => void;
    /** Make a smart list, from the current filters: the panel closes first. */
    onNewSmart: (kind: "playlist" | "collection") => void;
    onClose: () => void;
}) {
    const {views, isLoading} = usePreferences();
    const save = useSavePreference("views", e => toast.error(`Could not save: ${e.message}`));
    const [step, setStep] = useState<"list" | "name" | "delete">("list");
    const [name, setName] = useState("");
    const [pin, setPin] = useState(true);
    const mine = views.filter(v => v.sectionId === sectionId);
    const current = mine.find(v => v.query === query);
    // The whole list is written back, so never before the saved one has loaded
    const store = (items: SavedView[]) => {
        if (!isLoading) save.mutate({items});
    };
    const saveView = () => {
        const title = name.trim();
        if (!title || isLoading) return;
        store([...views, {id: newId(), name: title, sectionId, query, pinned: pin}]);
        toast.success(`Saved "${title}"`);
        onClose();
    };

    if (step === "name") {
        return (
            <TypeDialog isOpen title="Save this view" value={name} onChange={setName} placeholder="Name it" maxLength={40}
                        onClose={onClose} onDone={saveView} doneLabel="Save" canDone={!!name.trim() && !isLoading}>
                <Check title="Pin to the navigation" detail="Beside the library in the top bar, here and on the web" on={pin} onPress={() => setPin(p => !p)}/>
            </TypeDialog>
        );
    }
    if (step === "delete" && current) {
        return (
            <Dialog isOpen onClose={onClose} title={`Delete "${current.name}"?`}
                    message="The view goes away here, on the phone and on the web. The titles in it stay."
                    actions={[
                        {label: "Cancel", onPress: onClose, focusFirst: true},
                        {label: "Delete", primary: true, danger: true, onPress: () => {
                            store(views.filter(x => x.id !== current.id));
                            onClose();
                        }},
                    ]}/>
        );
    }
    const first = mine[0]?.id;
    return (
        <SidePanel isOpen onClose={onClose} title="Views">
            {mine.length ? <Group title="Saved views"/> : null}
            {mine.map(v => (
                <Row key={v.id} icon={v.pinned ? "mdi:pin" : "mdi:bookmark-outline"} title={v.name} selected={v.id === current?.id}
                     hasTVPreferredFocus={current ? v.id === current.id : v.id === first}
                     right={v.id === current?.id ? <CheckMark/> : null}
                     onPress={() => {
                         onOpen(v.query);
                         onClose();
                     }}/>
            ))}
            {query || mine.length ? <Group title="This view"/> : null}
            {current ? (
                <>
                    <Row icon={current.pinned ? "mdi:pin-off-outline" : "mdi:pin-outline"}
                         title={current.pinned ? "Unpin from the navigation" : "Pin to the navigation"}
                         onPress={() => store(views.map(v => v.id === current.id ? {...v, pinned: !v.pinned} : v))}/>
                    <Row icon="mdi:trash-can-outline" title="Delete this view" danger onPress={() => setStep("delete")}/>
                </>
            ) : query ? (
                <Row icon="mdi:bookmark-plus-outline" title="Save this view…" detail="Keep these filters and this sort under a name"
                     hasTVPreferredFocus={!mine.length} onPress={() => setStep("name")}/>
            ) : (
                <Row icon="mdi:information-outline" title="Filter or sort the library to save a view of it" disabled/>
            )}
            {canPlaylist || canCollection ? <Group title="Smart lists"/> : null}
            {canPlaylist ? (
                <Row icon="mdi:playlist-star" title="New smart playlist" detail={filtered ? "From these filters" : "Fills itself from rules"}
                     hasTVPreferredFocus={!mine.length && !query} onPress={() => {
                         onClose();
                         onNewSmart("playlist");
                     }}/>
            ) : null}
            {canCollection ? (
                <Row icon="mdi:auto-fix" title="New smart collection" detail={filtered ? "From these filters" : "Fills itself from rules"}
                     hasTVPreferredFocus={!mine.length && !query && !canPlaylist} onPress={() => {
                         onClose();
                         onNewSmart("collection");
                     }}/>
            ) : null}
        </SidePanel>
    );
}
