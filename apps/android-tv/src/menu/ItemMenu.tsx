// Everything that can be done with a Plex item, the TV's version of the
// phone's ItemMenu (apps/mobile/src/item/ItemMenu.tsx) and so of the web's:
// the same sections and permission checks, from useItemActions in
// @playarr/app-native. It opens as a side panel from a long OK press or the
// Menu key on a card, and from ⋮ More on a details page and in the player.
// Above the shared sections the TV adds what a card's menu needs to stand in
// for a page: play, resume or start over, and go to the show or season.
// Each option acts at once or opens one of the panels in ./dialogs.
import {useRef, useState} from "react";
import {Image, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {type PlexMediaItem, useItemArr, useMetadata} from "@playarr/core";
import {colors, radius} from "@playarr/theme";
import {SidePanel} from "@playarr/ui-native";
import {art, formatDuration, indexerSearchParams, type ItemDialog, subtitleOf, useCan, useItemActions} from "@playarr/app-native";
import {textStyle} from "../Page";
import {tvItemHref, tvPlayerHref} from "../ui/nav";
import {ArrDeleteDialog, ArrEditDialog, FilesDialog, HistoryDialog, ReleasesDialog, RenameDialog} from "./arrDialogs";
import {
    AdvancedDialog, CollectionDialog, DeleteDialog, EditDialog, InfoDialog, MatchDialog, OptimizeDialog, PlaylistDialog, SubtitlesDialog, VersionsDialog,
} from "./dialogs";
import {Group, LinkDialog, Row} from "./parts";

export interface ItemMenuOptions {
    /** Opened from Continue Watching, which offers to remove it. */
    inContinueWatching?: boolean;
    /** Opened on the item's own page: no "Open", and deleting it leaves the page. */
    onPage?: boolean;
    /** Opened in the player: nothing that would start playing or leave it. */
    inPlayer?: boolean;
}

type Shown = ItemDialog | { link: string; title: string };

/**
 * The menu for one item. Lists don't always carry everything the menu needs
 * (versions, collections, guids), so it reads the item's full metadata while
 * open. Kept mounted after the panel closes, so a dialog it opened stays up.
 */
export function ItemMenu({item: listed, isOpen, onClose, options, initialDialog}: {
    item: PlexMediaItem; isOpen: boolean; onClose: () => void; options: ItemMenuOptions;
    /** Open straight to one of its dialogs (Match on a Clean up row, Add subtitles in the player). */
    initialDialog?: ItemDialog;
}) {
    const [dialog, setDialog] = useState<Shown | null>(initialDialog ?? null);
    const {data: full} = useMetadata(isOpen || dialog ? listed.ratingKey : "");
    const item = full ?? listed;
    const router = useRouter();
    const closeDialog = () => setDialog(null);
    return (
        <>
            {isOpen ? (
                <Menu item={item} options={options} onClose={onClose}
                      onDialog={d => {
                          onClose();
                          setDialog(d);
                      }}/>
            ) : null}
            {dialog && typeof dialog === "object" ? <LinkDialog title={dialog.title} url={dialog.link} onClose={closeDialog}/> : null}
            {dialog && typeof dialog === "string" ? (
                <DialogFor dialog={dialog} item={item} onClose={closeDialog}
                           onDeleted={() => {
                               closeDialog();
                               // Deleted from its own page (or while playing it): that page is gone
                               if ((options.onPage || options.inPlayer) && router.canGoBack()) router.back();
                           }}/>
            ) : null}
        </>
    );
}

function DialogFor({dialog, item, onClose, onDeleted}: { dialog: ItemDialog; item: PlexMediaItem; onClose: () => void; onDeleted: () => void }) {
    const can = useCan();
    const {arr, search} = useItemArr(item);
    switch (dialog) {
        case "playlist": return <PlaylistDialog item={item} onClose={onClose}/>;
        case "collection": return <CollectionDialog item={item} onClose={onClose}/>;
        case "subtitles": return <SubtitlesDialog item={item} onClose={onClose}/>;
        case "edit": return <EditDialog item={item} onClose={onClose}/>;
        case "match": return <MatchDialog item={item} onClose={onClose}/>;
        case "versions": return <VersionsDialog item={item} canEdit={can("metadata.edit")} canDelete={can("media.delete")} onClose={onClose}/>;
        case "advanced": return <AdvancedDialog item={item} onClose={onClose}/>;
        case "info": return <InfoDialog item={item} onClose={onClose}/>;
        case "optimize": return <OptimizeDialog item={item} onClose={onClose}/>;
        case "delete": return <DeleteDialog item={item} onClose={onClose} onDeleted={onDeleted}/>;
    }
    // The rest need the title's entry in Sonarr or Radarr, which may still be loading
    if (!arr) return null;
    switch (dialog) {
        case "releases": return search ? <ReleasesDialog svc={arr.svc} target={search.props} title={search.name} onClose={onClose}/> : null;
        case "history": return <HistoryDialog svc={arr.svc} mediaId={arr.media.id} title={arr.media.title} onClose={onClose}/>;
        case "files": return <FilesDialog svc={arr.svc} media={arr.media} onClose={onClose}/>;
        case "rename": return <RenameDialog svc={arr.svc} media={arr.media} onClose={onClose}/>;
        case "arr-edit": return <ArrEditDialog svc={arr.svc} media={arr.media} onClose={onClose}/>;
        case "arr-delete": return <ArrDeleteDialog svc={arr.svc} media={arr.media} onClose={onClose}/>;
    }
    return null;
}

const clock = (ms: number) => {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};

interface TvAction {
    key: string;
    label: string;
    icon: string;
    detail?: string;
    run: () => void;
}

/** What the TV adds above the shared sections: playing it, and its show and season. */
function useWatchActions(item: PlexMediaItem, options: ItemMenuOptions, onClose: () => void): TvAction[] {
    const router = useRouter();
    if (options.inPlayer) return [];
    const go = (fn: () => void) => () => {
        onClose();
        fn();
    };
    const list: TvAction[] = [];
    const playable = item.type === "movie" || item.type === "episode";
    const resumeAt = playable ? item.viewOffset ?? 0 : 0;
    if (playable) {
        list.push(resumeAt
            ? {key: "play", label: `Resume from ${clock(resumeAt)}`, icon: "mdi:play", run: go(() => router.push(tvPlayerHref(item)))}
            : {key: "play", label: "Play", icon: "mdi:play", detail: formatDuration(item.duration) || undefined, run: go(() => router.push(tvPlayerHref(item)))});
        if (resumeAt) list.push({key: "start-over", label: "Start over", icon: "mdi:restart", run: go(() => router.push(tvPlayerHref(item, {fromStart: true})))});
    }
    if (!options.onPage) {
        list.push({key: "open", label: "Open details", icon: "mdi:information-outline", run: go(() => router.push(tvItemHref(item)))});
    }
    const showKey = item.type === "episode" ? item.grandparentRatingKey : item.type === "season" ? item.parentRatingKey : undefined;
    const showTitle = item.type === "episode" ? item.grandparentTitle : item.type === "season" ? item.parentTitle : undefined;
    if (showKey) {
        list.push({key: "show", label: `Go to ${showTitle ?? "the show"}`, icon: "mdi:television-classic",
            run: go(() => router.push(tvItemHref({ratingKey: showKey, type: "show", title: showTitle})))});
    }
    if (item.type === "episode" && item.parentRatingKey) {
        list.push({key: "season", label: item.parentIndex != null ? `Go to season ${item.parentIndex}` : "Go to the season", icon: "mdi:format-list-numbered",
            run: go(() => router.push(tvItemHref({ratingKey: item.parentRatingKey!, type: "season", title: item.parentTitle})))});
    }
    return list;
}

/** The list itself, mounted only while open so a grid of cards doesn't look every title up in Sonarr and Radarr. */
function Menu({item, options, onClose, onDialog}: {
    item: PlexMediaItem; options: ItemMenuOptions; onClose: () => void; onDialog: (d: Shown) => void;
}) {
    const router = useRouter();
    const watch = useWatchActions(item, options, onClose);
    const sections = useItemActions(item, {
        onClose, inContinueWatching: options.inContinueWatching,
        onDialog: d => onDialog(d),
        // The hub's Indexer search, prefilled with the title (IDs first), as the phone and the web open theirs
        openIndexerSearch: it => router.push({pathname: "/server", params: {section: "indexer-search", ...indexerSearchParams(it)}}),
        // In the player, Play next or Add to queue on an empty queue plays what
        // already plays: never a second player over this one
        openPlayer: first => {
            if (!options.inPlayer) router.push(tvPlayerHref(first));
            else if (first.ratingKey !== item.ratingKey) router.replace(tvPlayerHref(first));
        },
        // A TV has no browser to open Sonarr, Radarr or Plex in: a QR code opens it on a phone
        openUrl: url => onDialog({link: url, title: "Open on your phone"}),
    });
    const all = [...watch.length ? [{title: "Watch", actions: watch}] : [], ...sections];
    const sub = item.type === "episode"
        ? [item.grandparentTitle, subtitleOf(item)].filter(Boolean).join(" · ")
        : subtitleOf(item) ?? (item.year ? String(item.year) : undefined);
    const poster = item.type === "episode" ? item.grandparentThumb ?? item.thumb : item.thumb;
    // One choice per opening: a second OK while the panel closes would push
    // the page twice or add the title to the queue twice
    const picked = useRef(false);
    const pick = (run: () => void) => () => {
        if (picked.current) return;
        picked.current = true;
        run();
    };
    let first = true;
    return (
        <SidePanel isOpen onClose={onClose}>
            <View className="flex-row items-center gap-3 px-3 pb-1">
                <View className="overflow-hidden bg-content2" style={{width: 56, aspectRatio: 2 / 3, borderRadius: radius.small}}>
                    {poster ? <Image source={art(poster, 112, 168)} style={{width: "100%", height: "100%"}}/> : null}
                </View>
                <View className="flex-1">
                    <Text className="text-foreground font-semibold" style={textStyle("h2")} numberOfLines={2}>{item.title}</Text>
                    {sub ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{sub}</Text> : null}
                </View>
            </View>
            {all.map(s => (
                <View key={s.title} style={{gap: 2}}>
                    <Group title={s.title}/>
                    {s.actions.map(a => {
                        const focus = first;
                        first = false;
                        const danger = "danger" in a && !!a.danger;
                        return <Row key={a.key} icon={a.icon} title={a.label} detail={a.detail} danger={danger} hasTVPreferredFocus={focus} onPress={pick(a.run)}/>;
                    })}
                </View>
            ))}
            {!all.length ? <Text className="text-default-500 px-3" style={[textStyle("body"), {color: colors.default[500]}]}>Nothing to do with this.</Text> : null}
        </SidePanel>
    );
}
