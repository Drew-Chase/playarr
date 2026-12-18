// Everything that can be done with a Plex item, the phone's version of the
// web's ItemMenu (apps/web/src/components/media/ItemMenu.tsx): the same
// sections, the same permission checks. It opens from ⋮ on the details page
// and from a long press on a card; each option either acts at once or opens
// one of the sheets in ./dialogs.
import {useState} from "react";
import {Image, Linking, Pressable, ScrollView, Text, useWindowDimensions, View} from "react-native";
import {useRouter} from "expo-router";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {ARR_NAME, plexApi, type PlexMediaItem, plexWebUrl, useItemArr, useMetadata, useServiceUrls} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Icon, Sheet, toast} from "@playarr/ui-native";
import {art, subtitleOf} from "../media";
import {useCan, useUser} from "../session";
import {plexTitle, useOnWatchlist} from "../watchlist";
import {usePlayActions} from "../player/queue";
import {useOpenIndexerSearch} from "../server/downloader/link";
import {
    AdvancedSheet, ArrDeleteSheet, ArrEditSheet, CollectionSheet, DeleteSheet, EditSheet, FilesSheet, HistorySheet, InfoSheet,
    MatchSheet, OptimizeSheet, PlaylistSheet, ReleasesSheet, RenameSheet, SubtitlesSheet, VersionsSheet,
} from "./dialogs";

type Dialog = "playlist" | "collection" | "subtitles" | "edit" | "match" | "versions" | "advanced" | "info" | "optimize" | "delete"
    | "releases" | "history" | "files" | "rename" | "arr-edit" | "arr-delete";

type Action = { key: string; label: string; icon: string; run: () => void; detail?: string; danger?: boolean };

const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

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
    const closeDialog = () => setDialog(null);

    return (
        <>
            {isOpen ? <Menu item={item} onClose={onClose} inContinueWatching={inContinueWatching} onDialog={d => {
                onClose();
                setDialog(d);
            }}/> : null}
            {dialog ? <DialogFor dialog={dialog} item={item} onClose={closeDialog} onDeleted={() => {
                closeDialog();
                if (router.canGoBack()) router.back();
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
    const qc = useQueryClient();
    const can = useCan();
    const user = useUser();
    const {height} = useWindowDimensions();
    const isGuest = !!user.isGuest;
    const watchlist = useOnWatchlist(plexTitle(item));
    const {arr, search, autoSearch, url, isLoading} = useItemArr(item);
    const {data: urls} = useServiceUrls();
    const plexUrl = plexWebUrl(urls, item.ratingKey);
    const playback = usePlayActions(item);
    const openIndexerSearch = useOpenIndexerSearch();
    const playable = ["movie", "episode", "show", "season"].includes(item.type);

    const isTitle = item.type === "movie" || item.type === "show";
    const isCollection = (item.type as string) === "collection";
    const inProgress = (item.viewOffset ?? 0) > 0;
    const isWatched = item.type === "show" || item.type === "season"
        ? !!item.leafCount && (item as PlexMediaItem & { viewedLeafCount?: number }).viewedLeafCount === item.leafCount
        : !!item.viewCount;
    const manages = can("arr.manage");
    const maintains = can("metadata.edit");
    const service = ARR_NAME[arr?.svc ?? (item.type === "movie" ? "radarr" : "sonarr")];

    const run = (job: () => Promise<unknown>, done?: string) => {
        onClose();
        job().then(() => {
            if (done) toast.success(done);
            void qc.invalidateQueries({queryKey: ["plex"]});
        }, e => toast.error(errorText(e)));
    };
    // Home's row merges Plex's Continue Watching and On Deck, so drop it from
    // both at once and put it back if Plex says no.
    const removeFromContinueWatching = useMutation({
        mutationFn: () => plexApi.removeFromContinueWatching(item.ratingKey),
        onMutate: () => {
            const keys = [["plex", "continueWatching"], ["plex", "onDeck"]];
            const before = keys.map(key => qc.getQueryData<PlexMediaItem[]>(key));
            keys.forEach(key => qc.setQueryData<PlexMediaItem[]>(key, list => list?.filter(i => i.ratingKey !== item.ratingKey)));
            return () => keys.forEach((key, i) => qc.setQueryData(key, before[i]));
        },
        onError: (_e, _v, undo) => {
            undo?.();
            toast.error("Couldn't remove it from Continue Watching");
        },
    });

    const action = (key: string, label: string, icon: string, go: () => void, more: Partial<Action> = {}): Action => ({key, label, icon, run: go, ...more});
    const dialog = (key: Dialog, label: string, icon: string, more: Partial<Action> = {}) => action(key, label, icon, () => onDialog(key), more);
    const open = (to: string) => () => {
        onClose();
        void Linking.openURL(to);
    };

    const sections = ([
        ["Playback", playable && [
            action("play-next", "Play next", "mdi:playlist-play", () => {
                onClose();
                void playback.playNext();
            }),
            action("add-to-queue", "Add to queue", "mdi:playlist-plus", () => {
                onClose();
                void playback.addToQueue();
            }),
            playback.shuffle && action("shuffle", "Shuffle & play", "mdi:shuffle-variant", () => {
                onClose();
                void playback.shuffle?.();
            }),
        ]],
        ["Indexers", [can("indexers.search") && action("indexer-search", "Search indexers", "mdi:database-search-outline", () => {
            onClose();
            openIndexerSearch(item);
        })]],
        [service, (arr || isLoading) && [
            manages && (search || isLoading) && action("auto-search", "Auto search", "mdi:magnify",
                () => run(async () => {
                    const name = await autoSearch();
                    if (name) toast.success(`Searching for ${name}`);
                })),
            manages && (search || isLoading) && dialog("releases", "Manual search", "mdi:text-search"),
            can("activity.view") && dialog("history", "History", "mdi:history"),
            manages && isTitle && dialog("files", "Manage files", "mdi:file-multiple-outline"),
            manages && isTitle && dialog("rename", "Rename files", "mdi:rename-outline"),
            manages && isTitle && dialog("arr-edit", `Edit in ${service}`, "mdi:cog-outline"),
            manages && isTitle && dialog("arr-delete", `Delete from ${service}`, "mdi:trash-can-outline", {danger: true}),
            url && action("open-service", `Open in ${service}`, "mdi:open-in-new", open(url)),
        ]],
        ["Library", !isGuest && [
            isTitle && watchlist.available && action("watchlist", watchlist.onList ? "Remove from watchlist" : "Add to watchlist",
                watchlist.onList ? "mdi:bookmark-check" : "mdi:bookmark-plus-outline", () => {
                    onClose();
                    watchlist.toggle();
                }),
            dialog("playlist", "Add to playlist", "mdi:playlist-plus"),
            can("collections.manage") && isTitle && dialog("collection", "Collections", "mdi:folder-multiple-image"),
            can("subtitles.add") && !isCollection && item.type !== "show" && item.type !== "season"
                && dialog("subtitles", "Add subtitles", "mdi:subtitles-outline"),
            maintains && dialog("edit", "Edit details", "mdi:pencil"),
            maintains && isTitle && dialog("match", "Fix match", "mdi:link-variant"),
            ((maintains && item.type !== "season") || (can("media.delete") && (item.Media?.length ?? 0) > 1)) && (item.Media?.length ?? 0) > 0
                && dialog("versions", "Versions", "mdi:layers-triple-outline"),
            maintains && isTitle && dialog("advanced", "Advanced settings", "mdi:tune-variant"),
        ]],
        ["Plex", !isGuest && [
            // Partly watched counts too: marking it watched clears the resume point
            (isCollection || !isWatched || inProgress) && action("mark-watched", "Mark watched", "mdi:eye",
                () => run(() => plexApi.scrobble(item.ratingKey), "Marked watched"), inProgress ? {detail: "Clears where you stopped"} : {}),
            (isCollection || isWatched) && action("mark-unwatched", "Mark unwatched", "mdi:eye-off",
                () => run(() => plexApi.unscrobble(item.ratingKey), "Marked unwatched")),
            inContinueWatching && action("remove-cw", "Remove from Continue Watching", "mdi:close-circle-outline", () => {
                onClose();
                removeFromContinueWatching.mutate();
            }, {detail: "Keeps where you stopped"}),
            plexUrl && action("open-plex", "Open in Plex", "mdi:open-in-new", open(plexUrl)),
        ]],
        ["Manage", [
            (item.type === "movie" || item.type === "episode") && dialog("info", "Media info", "mdi:information-outline", {detail: "Files, video, audio and subtitles"}),
            maintains && action("refresh", "Refresh metadata", "mdi:refresh",
                () => run(() => plexApi.refreshItem(item.ratingKey, false), `Refreshing ${item.title}`), {detail: "Fill in missing details and artwork"}),
            maintains && action("refresh-all", "Refresh all metadata", "mdi:database-refresh-outline",
                () => run(() => plexApi.refreshItem(item.ratingKey, true), `Refreshing ${item.title}`), {detail: "Replace all details that aren't locked"}),
            maintains && action("analyze", "Analyze media", "mdi:chart-timeline-variant",
                () => run(() => plexApi.analyzeItem(item.ratingKey), `Analyzing ${item.title}`), {detail: "Read the files' streams and bitrate"}),
            ["movie", "show", "season", "episode"].includes(item.type) && can("libraries.manage")
                && dialog("optimize", "Optimize", "mdi:movie-cog-outline", {detail: "Have Plex convert it ahead of time"}),
            can("media.delete") && dialog("delete", "Delete from disk", "mdi:delete-forever-outline", {danger: true}),
        ]],
    ] as [string, (Action | false | "" | undefined | null)[] | false | undefined][])
        .map(([title, list]) => ({title, actions: (list || []).filter((a): a is Action => !!a)}))
        .filter(s => s.actions.length > 0);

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
