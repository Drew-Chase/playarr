import {type ComponentProps, type ReactElement, useState} from "react";
import {Dropdown, DropdownItem, DropdownMenu, DropdownSection, DropdownTrigger} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQueryClient} from "@tanstack/react-query";
import {useNavigate} from "react-router-dom";
import {toast} from "sonner";
import {useItemMaintenance} from "../../hooks/useArr.ts";
import {useServiceUrls} from "../../hooks/useDiscover.ts";
import {useItemArr} from "../../hooks/useItemArr.ts";
import {useMetadata} from "../../hooks/usePlex.ts";
import {plexTitle, useOnWatchlist} from "../../hooks/useWatchlist.ts";
import {ARR_NAME} from "../../lib/arr.ts";
import {plexApi} from "../../lib/plex.ts";
import {plexWebUrl} from "../../lib/serviceLinks.ts";
import type {PlexMediaItem} from "../../lib/types.ts";
import {plexIndexerSearchPath} from "../../lib/usenet.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {HistoryModal} from "../arr/ArrHistory.tsx";
import {DeleteArrModal, EditArrModal} from "../arr/ArrManageModals.tsx";
import FilesModal from "../arr/FilesModal.tsx";
import RenameModal from "../arr/RenameModal.tsx";
import ManualSearchModal from "../discover/ManualSearchModal.tsx";
import AddSubtitlesModal from "./AddSubtitlesModal.tsx";
import AdvancedSettingsModal from "./AdvancedSettingsModal.tsx";
import DeleteMediaModal from "./DeleteMediaModal.tsx";
import EditMetadataModal from "./EditMetadataModal.tsx";
import FixMatchModal from "./FixMatchModal.tsx";
import MediaInfoModal from "./MediaInfoModal.tsx";
import DownloadModal, {downloadableFiles} from "./DownloadModal.tsx";
import {startDownload} from "../../lib/download.ts";
import OptimizeModal from "./OptimizeModal.tsx";
import VersionsModal from "./VersionsModal.tsx";
import {AddToCollectionModal, AddToPlaylistModal} from "./SaveToListModal.tsx";

/** Playing from a card, which has no buttons of its own for it. */
export interface PlayActions {
    play: () => void;
    playNext: () => void;
    addToQueue: () => void;
    /** Shows and seasons only. */
    shuffle?: () => void;
}

interface MenuProps {
    item: PlexMediaItem;
    /** Adds the play, queue and watchlist options a card needs. */
    playback?: PlayActions;
    isWatched: boolean;
    onWatchedChange?: (watched: boolean) => void;
    /** Shown on a Continue Watching card: offers to take it off that row. */
    inContinueWatching?: boolean;
}

type Dialog = "info" | "download" | "manual-search" | "playlist" | "collection" | "subtitles" | "edit" | "match" | "advanced" | "versions" | "optimize" | "delete-files"
    | "arr-edit" | "arr-files" | "arr-rename" | "arr-delete" | "arr-history";

type Action = { key: string; label: string; icon: string; run: () => void; description?: string; danger?: boolean };

/** Whether the menu would have anything in it for this user. */
export function useHasItemMenu(): boolean {
    const {isGuest, can} = useAuth();
    return !isGuest || can("arr.manage") || can("activity.view") || can("indexers.search");
}

/**
 * The options themselves. Mounted only while the menu is open, so a grid of
 * cards doesn't look every title up in Sonarr and Radarr.
 */
function ItemMenuList({item, playback, isWatched, onWatchedChange, inContinueWatching, onDialog, ...rest}: MenuProps & { onDialog: (d: Dialog) => void }) {
    const navigate = useNavigate();
    const qc = useQueryClient();
    const {isGuest, can} = useAuth();
    const maintenance = useItemMaintenance(item.ratingKey, item.title);
    const watchlist = useOnWatchlist(plexTitle(item));
    const {arr, search, autoSearch, url, isLoading} = useItemArr(item);
    const {data: urls} = useServiceUrls();
    const plexUrl = plexWebUrl(urls, item.ratingKey);

    const isTitle = item.type === "movie" || item.type === "show";
    const isCollectionType = isCollection(item);
    const inProgress = (item.viewOffset ?? 0) > 0;
    const manages = can("arr.manage");
    const maintains = can("metadata.edit");
    const service = ARR_NAME[arr?.svc ?? (item.type === "movie" ? "radarr" : "sonarr")];

    const mark = async (watched: boolean) => {
        onWatchedChange?.(watched);
        try {
            await (watched ? plexApi.scrobble(item.ratingKey) : plexApi.unscrobble(item.ratingKey));
            void qc.invalidateQueries({queryKey: ["plex"]});
        } catch {
            onWatchedChange?.(!watched);
            toast.error("Failed to update watch state");
        }
    };
    // Home's row merges Plex's Continue Watching and On Deck, so drop it from both
    // at once and put it back if Plex says no.
    const removeFromContinueWatching = async () => {
        const keys = [["plex", "continueWatching"], ["plex", "onDeck"]];
        const before = keys.map(key => qc.getQueryData<PlexMediaItem[]>(key));
        keys.forEach(key => qc.setQueryData<PlexMediaItem[]>(key, list => list?.filter(i => i.ratingKey !== item.ratingKey)));
        try {
            await plexApi.removeFromContinueWatching(item.ratingKey);
        } catch {
            keys.forEach((key, i) => qc.setQueryData(key, before[i]));
            toast.error("Couldn't remove it from Continue Watching");
        }
    };
    const action = (key: string, label: string, icon: string, run: () => void, more: Partial<Action> = {}): Action => ({key, label, icon, run, ...more});
    const dialog = (key: Dialog, label: string, icon: string, more: Partial<Action> = {}) => action(key, label, icon, () => onDialog(key), more);
    const open = (to: string) => () => void window.open(to, "_blank");

    const sections = ([
        ["Playback", playback && [
            action("play", "Play", "mdi:play", playback.play),
            action("play-next", "Play Next", "mdi:playlist-play", playback.playNext),
            action("add-to-queue", "Add to Queue", "mdi:playlist-plus", playback.addToQueue),
            playback.shuffle && action("shuffle", "Shuffle & Play", "mdi:shuffle-variant", playback.shuffle),
        ]],
        ["Indexers", [can("indexers.search") && action("indexer-search", "Search indexers", "mdi:database-search-outline", () => navigate(plexIndexerSearchPath(item)))]],
        // While it's looked up the options hold their place, greyed out, so the
        // menu doesn't move under the pointer.
        [service, (arr || isLoading) && [
            manages && (search || isLoading) && action("auto-search", "Auto Search", "mdi:magnify", () => void autoSearch()),
            manages && (search || isLoading) && dialog("manual-search", "Manual Search", "mdi:text-search"),
            can("activity.view") && dialog("arr-history", "History…", "mdi:history"),
            manages && isTitle && dialog("arr-files", "Manage files…", "mdi:file-multiple-outline"),
            manages && isTitle && dialog("arr-rename", "Rename files…", "mdi:rename-outline"),
            manages && isTitle && dialog("arr-edit", `Edit in ${service}…`, "mdi:cog-outline"),
            manages && isTitle && dialog("arr-delete", `Delete from ${service}…`, "mdi:trash-can-outline", {danger: true}),
            url && action("open-service", `Open in ${service}`, "mdi:open-in-new", open(url)),
        ]],
        ["Library", !isGuest && [
            playback && isTitle && watchlist.available && action("watchlist", watchlist.listed ? "Remove from Watchlist" : "Add to Watchlist",
                watchlist.listed ? "mdi:bookmark" : "mdi:bookmark-outline", watchlist.toggle),
            dialog("playlist", "Add to Playlist…", "mdi:playlist-plus"),
            can("collections.manage") && isTitle && dialog("collection", "Collections…", "mdi:folder-multiple-image"),
            can("subtitles.add") && !isCollectionType && dialog("subtitles", "Add Subtitles…", "mdi:subtitles-outline"),
            maintains && dialog("edit", "Edit Details & Artwork…", "mdi:pencil"),
            // Plex matches and advanced settings belong to movies and shows, not seasons or episodes.
            maintains && isTitle && dialog("match", "Fix Match…", "mdi:link-variant"),
            ((maintains && item.type !== "season") || (can("media.delete") && (item.Media?.length ?? 0) > 1))
                && dialog("versions", maintains && item.type !== "episode" ? "Versions & Merging…" : "Versions…", "mdi:layers-triple-outline"),
            maintains && isTitle && dialog("advanced", "Advanced Settings…", "mdi:tune-variant"),
        ]],
        ["Plex", !isGuest && [
            // Partly watched counts too, even after an earlier full watch:
            // marking it watched clears the resume point.
            (isCollectionType || !isWatched || inProgress) && action("mark-watched", "Mark Watched", "mdi:eye", () => void mark(true),
                inProgress ? {description: "Clear where you stopped"} : {}),
            (isCollectionType || isWatched) && action("mark-unwatched", "Mark Unwatched", "mdi:eye-off", () => void mark(false)),
            inContinueWatching && action("remove-continue-watching", "Remove from Continue Watching", "mdi:close-circle-outline",
                () => void removeFromContinueWatching(), {description: "Keeps where you stopped"}),
            plexUrl && action("open-plex", "Open in Plex", "mdi:open-in-new", open(plexUrl)),
        ]],
        ["Manage", [
            (item.type === "movie" || item.type === "episode") && dialog("info", "Media Info…", "mdi:information-outline", {description: "Files, video, audio and subtitles"}),
            // One file downloads at once; several open a list to pick from
            (item.type === "movie" || item.type === "episode") && action("download", "Download", "mdi:download", () => {
                const files = downloadableFiles(item);
                if (files.length === 1) void startDownload(item.ratingKey, files[0].partId);
                else onDialog("download");
            }, {description: "The original file"}),
            maintains && action("refresh", "Refresh Metadata", "mdi:refresh", () => maintenance.refresh.mutate(false), {description: "Fill in missing details and artwork"}),
            maintains && action("refresh-all", "Refresh All Metadata", "mdi:database-refresh-outline", () => maintenance.refresh.mutate(true),
                {description: "Replace all details that aren't locked"}),
            maintains && action("analyze", "Analyze Media", "mdi:chart-timeline-variant", () => maintenance.analyze.mutate(), {description: "Read the files' streams and bitrate"}),
            ["movie", "show", "season", "episode"].includes(item.type) && can("libraries.manage")
                && dialog("optimize", "Optimize…", "mdi:movie-cog-outline", {description: "Have Plex convert it ahead of time"}),
            can("media.delete") && dialog("delete-files", "Delete from Disk…", "mdi:delete-forever-outline", {danger: true}),
        ]],
    ] as [string, (Action | false | "" | undefined)[] | false | undefined][])
        .map(([title, list]) => ({title, actions: (list || []).filter((a): a is Action => !!a)}))
        .filter(s => s.actions.length > 0);

    return (
        // `rest` is what HeroUI's Dropdown gives its menu
        <DropdownMenu {...rest} disabledKeys={isLoading ? sections.find(s => s.title === service)?.actions.map(a => a.key) : undefined} aria-label={`Actions for ${item.title}`}
                      onAction={key => sections.flatMap(s => s.actions).find(a => a.key === key)?.run()}>
            {sections.map((s, i) => (
                <DropdownSection key={s.title} title={s.title} showDivider={i < sections.length - 1}>
                    {s.actions.map(a => (
                        <DropdownItem key={a.key} description={a.description} className={a.danger ? "text-danger" : undefined} color={a.danger ? "danger" : "default"}
                                      startContent={<Icon icon={a.icon} width="18"/>}>
                            {a.label}
                        </DropdownItem>
                    ))}
                </DropdownSection>
            ))}
        </DropdownMenu>
    );
}

const isCollection = (item: PlexMediaItem) => item.type === "show" || item.type === "season";

function ItemDialog({item: listed, dialog, onChange, onDeleted}: {
    item: PlexMediaItem; dialog: Dialog; onChange: (d: Dialog | null) => void; onDeleted?: () => void;
}) {
    const {can} = useAuth();
    // List items are partial; the dialogs get everything once it's there.
    const {data} = useMetadata(listed.ratingKey);
    const item = data ?? listed;
    const {arr, search} = useItemArr(listed);
    const onClose = () => onChange(null);
    switch (dialog) {
        case "playlist":
            return <AddToPlaylistModal isOpen onClose={onClose} items={[item]}/>;
        case "collection":
            return <AddToCollectionModal isOpen onClose={onClose} items={[item]}/>;
        case "subtitles":
            return <AddSubtitlesModal item={item} onClose={onClose}/>;
        case "edit":
            return <EditMetadataModal isOpen onClose={onClose} item={item}/>;
        case "match":
            return <FixMatchModal item={item} onClose={onClose}/>;
        case "advanced":
            return <AdvancedSettingsModal item={item} onClose={onClose}/>;
        case "download":
            return <DownloadModal item={item} onClose={onClose}/>;
        case "info":
            return <MediaInfoModal item={item} onClose={onClose}/>;
        case "versions":
            return <VersionsModal item={item} onClose={onClose}/>;
        case "optimize":
            return <OptimizeModal title={[item.grandparentTitle ?? (item.type === "season" ? item.parentTitle : undefined), item.title].filter(Boolean).join(" · ")}
                                  source={{rating_key: item.ratingKey}} section={String(item.librarySectionID ?? "")}
                                  many={isCollection(item)} onClose={onClose}/>;
        case "delete-files":
            return <DeleteMediaModal item={item} arr={can("arr.manage") ? arr : undefined} onClose={onClose} onDeleted={onDeleted ?? onClose}/>;
        case "manual-search":
            return search ? <ManualSearchModal isOpen onClose={onClose} title={`Search: ${search.name}`} {...search.props}/> : null;
    }
    if (!arr) return null;
    switch (dialog) {
        case "arr-edit":
            return <EditArrModal svc={arr.svc} media={arr.media} onClose={onClose}/>;
        case "arr-files":
            return <FilesModal svc={arr.svc} media={arr.media} onClose={onClose} onRename={() => onChange("arr-rename")}/>;
        case "arr-rename":
            return <RenameModal svc={arr.svc} media={arr.media} onClose={onClose}/>;
        case "arr-delete":
            return <DeleteArrModal svc={arr.svc} media={arr.media} onClose={onClose}/>;
        case "arr-history":
            return <HistoryModal svc={arr.svc} mediaId={arr.media.id} title={arr.media.title} canManage={can("arr.manage")} onClose={onClose}/>;
    }
}

/**
 * Everything that can be done with a movie, show, season or episode: the
 * details page's ⋮ menu, and the ⋮ and right-click menu of every card.
 */
export default function ItemMenu({children, dropdownProps, onDeleted, ...menu}: MenuProps & {
    /** The button that opens it. */
    children: ReactElement;
    dropdownProps?: Partial<ComponentProps<typeof Dropdown>>;
    onDeleted?: () => void;
}) {
    const [dialog, setDialog] = useState<Dialog | null>(null);
    return (
        // Portals still pass their events up the React tree: a click or
        // right-click in a dialog must not reach the card behind it.
        <div className="contents" onClick={e => e.stopPropagation()} onContextMenu={e => e.stopPropagation()}>
            <Dropdown classNames={{base: "card-menu"}} {...dropdownProps}>
                <DropdownTrigger>{children}</DropdownTrigger>
                <ItemMenuList {...menu} onDialog={setDialog}/>
            </Dropdown>
            {dialog && <ItemDialog item={menu.item} dialog={dialog} onChange={setDialog} onDeleted={onDeleted}/>}
        </div>
    );
}
