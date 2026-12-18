// Everything that can be done with a Plex item, as the web's ItemMenu
// (apps/web/src/components/media/ItemMenu.tsx) lists it: the same sections,
// the same permission checks. This decides which actions apply and runs the
// ones that act at once; each app draws the menu and the dialogs the others
// open (the phone's sheets in apps/mobile/src/item/dialogs.tsx).
import {Linking} from "react-native";
import {useMutation, useQueryClient} from "@tanstack/react-query";
import {ARR_NAME, plexApi, type PlexMediaItem, plexWebUrl, useItemArr, useServiceUrls} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {usePlayActions} from "./queue";
import {useCan, useUser} from "./session";
import {plexTitle, useOnWatchlist} from "./watchlist";

/** The dialogs an item action can open; each app draws its own. */
export type ItemDialog = "playlist" | "collection" | "subtitles" | "edit" | "match" | "versions" | "advanced" | "info" | "optimize" | "delete"
    | "releases" | "history" | "files" | "rename" | "arr-edit" | "arr-delete";

export interface ItemAction {
    key: string;
    label: string;
    /** An `mdi:` icon. */
    icon: string;
    /** Does it: closes the menu and acts, or opens `dialog` through onDialog. */
    run: () => void;
    detail?: string;
    danger?: boolean;
    /** Set when the action opens a dialog rather than acting at once. */
    dialog?: ItemDialog;
}

export interface ItemActionSection {
    title: string;
    actions: ItemAction[];
}

export interface ItemActionOptions {
    /** Close the menu; called before every action. */
    onClose: () => void;
    /** Open one of the dialogs, after the menu has closed. */
    onDialog: (dialog: ItemDialog) => void;
    /** Opened from Continue Watching, which offers to remove it. */
    inContinueWatching?: boolean;
    /** Start the player on an item (Play next or Add to queue on an empty queue). */
    openPlayer: (item: PlexMediaItem) => void;
    /** Open the indexer search for the item. */
    openIndexerSearch: (item: PlexMediaItem) => void;
    /** Open a link in Sonarr, Radarr or Plex; the system's browser by default. */
    openUrl?: (url: string) => void;
}

const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
const openInBrowser = (url: string) => void Linking.openURL(url);

/**
 * The sections of actions for one item, only those this user may do and that
 * apply to it; empty sections are left out. Lists don't always carry
 * everything this needs (versions, collections, guids), so pass the item's
 * full metadata where there is one.
 */
export function useItemActions(item: PlexMediaItem, {
    onClose, onDialog, inContinueWatching, openPlayer, openIndexerSearch, openUrl = openInBrowser,
}: ItemActionOptions): ItemActionSection[] {
    const qc = useQueryClient();
    const can = useCan();
    const user = useUser();
    const isGuest = !!user.isGuest;
    const watchlist = useOnWatchlist(plexTitle(item));
    const {arr, search, autoSearch, url, isLoading} = useItemArr(item);
    const {data: urls} = useServiceUrls();
    const plexUrl = plexWebUrl(urls, item.ratingKey);
    const playback = usePlayActions(item, openPlayer);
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

    const action = (key: string, label: string, icon: string, go: () => void, more: Partial<ItemAction> = {}): ItemAction => ({key, label, icon, run: go, ...more});
    const dialog = (key: ItemDialog, label: string, icon: string, more: Partial<ItemAction> = {}) =>
        action(key, label, icon, () => onDialog(key), {dialog: key, ...more});
    const open = (to: string) => () => {
        onClose();
        openUrl(to);
    };

    return ([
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
    ] as [string, (ItemAction | false | "" | undefined | null)[] | false | undefined][])
        .map(([title, list]) => ({title, actions: (list || []).filter((a): a is ItemAction => !!a)}))
        .filter(s => s.actions.length > 0);
}
