// Saved views of a library, the phone's version of the web's SavedViews menu:
// open one, pin it to the web's navigation, delete it, save the current one,
// and make a smart playlist or collection from the current filters. Views
// are the user's preferences on the server, shared with the web.
import {type ReactNode, useState} from "react";
import {Alert, Pressable, ScrollView, Switch, Text, useWindowDimensions, View} from "react-native";
import {type SavedView, usePreferences, useSavePreference} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Input, Sheet, toast} from "@playarr/ui-native";

function Row({icon, title, detail, right, danger, onPress}: {
    icon: string; title: string; detail?: string; right?: ReactNode; danger?: boolean; onPress: () => void;
}) {
    return (
        <Pressable onPress={onPress} accessibilityRole="button" className="flex-row items-center gap-3 py-3 px-1 rounded-medium active:bg-content2">
            <Icon icon={icon} size={20} color={danger ? colors.danger.DEFAULT : colors.default[500]}/>
            <View className="flex-1">
                <Text className="text-base" style={{color: danger ? colors.danger.DEFAULT : colors.foreground}} numberOfLines={1}>{title}</Text>
                {detail ? <Text className="text-default-500 text-xs" numberOfLines={2}>{detail}</Text> : null}
            </View>
            {right}
        </Pressable>
    );
}

const Group = ({title}: { title: string }) => <Text className="text-default-500 text-xs font-semibold uppercase pt-2 px-1">{title}</Text>;

/** The saved view this query is, if any. */
export function useCurrentView(sectionId: string, query: string) {
    const {views} = usePreferences();
    return views.filter(v => v.sectionId === sectionId).find(v => v.query === query);
}

export function ViewsSheet({sectionId, query, filtered, canPlaylist, canCollection, onOpen, onSmart, onClose}: {
    sectionId: string;
    /** The current view's query string ("" for the plain library). */
    query: string;
    /** There are filters to make a smart list from. */
    filtered: boolean;
    canPlaylist: boolean;
    canCollection: boolean;
    onOpen: (query: string) => void;
    onSmart: (kind: "playlist" | "collection") => void;
    onClose: () => void;
}) {
    const {height} = useWindowDimensions();
    const {views, isLoading} = usePreferences();
    const save = useSavePreference("views", e => toast.error(`Could not save: ${e.message}`));
    const [naming, setNaming] = useState(false);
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
        const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
        store([...views, {id, name: title, sectionId, query, pinned: pin}]);
        toast.success(`Saved "${title}"`);
        setNaming(false);
        setName("");
    };
    const remove = (v: SavedView) => Alert.alert(`Delete "${v.name}"?`, "The view goes away here and on the web. The titles in it stay.", [
        {text: "Cancel", style: "cancel"},
        {text: "Delete", style: "destructive", onPress: () => store(views.filter(x => x.id !== v.id))},
    ]);

    const form = (
        <>
            <Input label="Name" placeholder="Unwatched 4K" value={name} onChangeText={setName} maxLength={40} autoFocus
                   returnKeyType="done" onSubmitEditing={saveView}/>
            <View className="flex-row items-center justify-between">
                <View className="flex-1 pr-3">
                    <Text className="text-foreground text-base">Pin to the navigation</Text>
                    <Text className="text-default-500 text-xs">It shows beside the library in the web app's navigation.</Text>
                </View>
                <Switch value={pin} onValueChange={setPin} trackColor={{true: colors.primary.DEFAULT}}/>
            </View>
        </>
    );

    return (
        <Sheet isOpen onClose={naming ? () => setNaming(false) : onClose} title={naming ? "Save this view" : "Views"}
               actions={naming ? <>
                   <Button variant="light" onPress={() => setNaming(false)}>Cancel</Button>
                   <Button color="primary" isDisabled={!name.trim() || isLoading} onPress={saveView}>Save</Button>
               </> : undefined}>
            {naming ? form : <ScrollView style={{maxHeight: height * 0.6}} contentContainerClassName="gap-0.5">
                {mine.length ? <Group title="Saved views"/> : null}
                {mine.map(v => (
                    <Row key={v.id} icon={v.pinned ? "mdi:pin" : "mdi:bookmark-outline"} title={v.name}
                         right={v.id === current?.id ? <Icon icon="mdi:check" color={colors.primary.DEFAULT}/> : null}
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
                        <Row icon="mdi:trash-can-outline" title="Delete this view" danger onPress={() => remove(current)}/>
                    </>
                ) : query ? (
                    <Row icon="mdi:bookmark-plus-outline" title="Save this view…" detail="Keep these filters and this sort under a name"
                         onPress={() => setNaming(true)}/>
                ) : mine.length ? (
                    <Text className="text-default-500 text-sm px-1 py-2">Filter or sort the library to save a view of it.</Text>
                ) : null}
                {canPlaylist || canCollection ? <Group title="Smart lists"/> : null}
                {canPlaylist ? (
                    <Row icon="mdi:playlist-star" title="New smart playlist" detail={filtered ? "From these filters" : "Fills itself from rules"}
                         onPress={() => onSmart("playlist")}/>
                ) : null}
                {canCollection ? (
                    <Row icon="mdi:auto-fix" title="New smart collection" detail={filtered ? "From these filters" : "Fills itself from rules"}
                         onPress={() => onSmart("collection")}/>
                ) : null}
                {!mine.length && !query && !canPlaylist && !canCollection ? (
                    <Text className="text-default-500 text-sm px-1 py-4">Filter or sort the library to save a view of it.</Text>
                ) : null}
            </ScrollView>}
        </Sheet>
    );
}
