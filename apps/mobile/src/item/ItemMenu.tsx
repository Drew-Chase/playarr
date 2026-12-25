// Everything that can be done with a Plex item, the phone's version of the
// web's ItemMenu (apps/web/src/components/media/ItemMenu.tsx): the same
// sections, the same permission checks. It opens from ⋮ on the details page
// and from a long press on a card; each option either acts at once or opens
// one of the sheets in ./dialogs. Which options apply is useItemActions in
// @playarr/app-native, shared with the TV.
import {useState} from "react";
import {Image, Pressable, ScrollView, Text, useWindowDimensions, View} from "react-native";
import {usePathname, useRouter} from "expo-router";
import {type PlexMediaItem, useItemArr, useMetadata} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Icon, Sheet} from "@playarr/ui-native";
import {art, type ItemDialog, subtitleOf, useCan, useItemActions} from "@playarr/app-native";
import {useOpenIndexerSearch} from "../server/downloader/link";
import {
    AdvancedSheet, ArrDeleteSheet, ArrEditSheet, CollectionSheet, DeleteSheet, EditSheet, FilesSheet, HistorySheet, InfoSheet,
    MatchSheet, OptimizeSheet, PlaylistSheet, ReleasesSheet, RenameSheet, SubtitlesSheet, VersionsSheet,
} from "./dialogs";

type Dialog = ItemDialog;

/**
 * The menu for one item. Lists don't always carry everything the menu needs
 * (versions, collections, guids), so it reads the item's full metadata while open.
 */
export function ItemMenu({item: listed, isOpen, onClose, inContinueWatching}: {
    item: PlexMediaItem; isOpen: boolean; onClose: () => void; inContinueWatching?: boolean;
}) {
    const [dialog, setDialog] = useState<Dialog | null>(null);
    const {data: full} = useMetadata(isOpen || dialog ? listed.ratingKey : "");
    const item = full ?? listed;
    const router = useRouter();
    const pathname = usePathname();
    const closeDialog = () => setDialog(null);

    return (
        <>
            {isOpen ? <Menu item={item} onClose={onClose} inContinueWatching={inContinueWatching} onDialog={d => {
                onClose();
                setDialog(d);
            }}/> : null}
            {dialog ? <DialogFor dialog={dialog} item={item} onClose={closeDialog} onDeleted={() => {
                closeDialog();
                // Deleted from its own page: that page is gone. From a card, the list it is in stays
                const own = [`/item/${listed.ratingKey}`, `/collection/${listed.ratingKey}`];
                if (own.includes(pathname) && router.canGoBack()) router.back();
            }}/> : null}
        </>
    );
}

function DialogFor({dialog, item, onClose, onDeleted}: { dialog: Dialog; item: PlexMediaItem; onClose: () => void; onDeleted: () => void }) {
    const can = useCan();
    const {arr, search} = useItemArr(item);
    switch (dialog) {
        case "playlist": return <PlaylistSheet item={item} onClose={onClose}/>;
        case "collection": return <CollectionSheet item={item} onClose={onClose}/>;
        case "subtitles": return <SubtitlesSheet item={item} onClose={onClose}/>;
        case "edit": return <EditSheet item={item} onClose={onClose}/>;
        case "match": return <MatchSheet item={item} onClose={onClose}/>;
        case "versions": return <VersionsSheet item={item} canEdit={can("metadata.edit")} canDelete={can("media.delete")} onClose={onClose}/>;
        case "advanced": return <AdvancedSheet item={item} onClose={onClose}/>;
        case "info": return <InfoSheet item={item} onClose={onClose}/>;
        case "optimize": return <OptimizeSheet item={item} onClose={onClose}/>;
        case "delete": return <DeleteSheet item={item} onClose={onClose} onDeleted={onDeleted}/>;
    }
    // The rest need the title's entry in Sonarr or Radarr, which may still be loading
    if (!arr) return null;
    switch (dialog) {
        case "releases": return search ? <ReleasesSheet svc={arr.svc} target={search.props} title={search.name} onClose={onClose}/> : null;
        case "history": return <HistorySheet svc={arr.svc} mediaId={arr.media.id} title={arr.media.title} onClose={onClose}/>;
        case "files": return <FilesSheet svc={arr.svc} media={arr.media} onClose={onClose}/>;
        case "rename": return <RenameSheet svc={arr.svc} media={arr.media} onClose={onClose}/>;
        case "arr-edit": return <ArrEditSheet svc={arr.svc} media={arr.media} onClose={onClose}/>;
        case "arr-delete": return <ArrDeleteSheet svc={arr.svc} media={arr.media} onClose={onClose}/>;
    }
    return null;
}

/** The list itself, mounted only while open so a grid of cards doesn't look every title up in Sonarr and Radarr. */
function Menu({item, onClose, onDialog, inContinueWatching}: {
    item: PlexMediaItem; onClose: () => void; onDialog: (d: Dialog) => void; inContinueWatching?: boolean;
}) {
    const router = useRouter();
    const {height} = useWindowDimensions();
    const openIndexerSearch = useOpenIndexerSearch();
    const sections = useItemActions(item, {
        onClose, onDialog, inContinueWatching, openIndexerSearch,
        openPlayer: first => router.push({pathname: "/player/[id]", params: {id: first.ratingKey}}),
    });

    const sub = item.type === "episode" ? item.grandparentTitle : subtitleOf(item) ?? (item.year ? String(item.year) : undefined);
    return (
        <Sheet isOpen onClose={onClose}>
            <View className="flex-row items-center gap-3">
                <View className="w-12 aspect-[2/3] rounded-small overflow-hidden bg-content2">
                    {item.thumb || item.grandparentThumb
                        ? <Image source={art(item.type === "episode" ? item.grandparentThumb ?? item.thumb : item.thumb, 96, 144)} className="w-full h-full"/>
                        : null}
                </View>
                <View className="flex-1">
                    <Text className="text-foreground text-base font-semibold" numberOfLines={2}>{item.title}</Text>
                    {sub ? <Text className="text-default-500 text-xs" numberOfLines={1}>{sub}</Text> : null}
                </View>
            </View>
            <ScrollView style={{maxHeight: height * 0.62}} contentContainerClassName="gap-3">
                {sections.map(s => (
                    <View key={s.title} className="gap-1">
                        <Text className="text-default-500 text-xs font-medium uppercase tracking-wide px-1">{s.title}</Text>
                        <View className="bg-content2 rounded-large overflow-hidden">
                            {s.actions.map((a, i) => (
                                <Pressable key={a.key} onPress={a.run} accessibilityRole="button" accessibilityLabel={a.label}
                                           className={`flex-row items-center gap-3 px-4 py-3 active:bg-default-200 ${i ? "border-t border-divider" : ""}`}>
                                    <Icon icon={a.icon} size={22} color={a.danger ? colors.danger.DEFAULT : colors.default[600]}/>
                                    <View className="flex-1">
                                        <Text className="text-base" style={{color: a.danger ? colors.danger.DEFAULT : colors.foreground}}>{a.label}</Text>
                                        {a.detail ? <Text className="text-default-500 text-xs">{a.detail}</Text> : null}
                                    </View>
                                </Pressable>
                            ))}
                        </View>
                    </View>
                ))}
            </ScrollView>
        </Sheet>
    );
}
