import {useEffect, useMemo, useState} from "react";
import SessionDetails from "../components/activity/SessionDetails.tsx";
import ServerStats from "../components/activity/ServerStats.tsx";
import WatchPartyRooms from "../components/activity/WatchPartyRooms.tsx";
import {Link, useSearchParams} from "react-router-dom";
import {
    Button,
    Checkbox,
    Chip,
    Dropdown,
    DropdownItem,
    DropdownMenu,
    DropdownTrigger,
    Modal,
    ModalBody,
    ModalContent,
    ModalFooter,
    ModalHeader,
    Pagination,
    Progress,
    Spinner,
    Switch,
    Tab,
    Tabs,
    Input,
    Tooltip,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useArrQueue, useNowPlaying, useWatchPartyRooms, useQueueActions, useTerminateSession, useWanted, useWantedSearch} from "../hooks/useArr.ts";
import {HistoryList} from "../components/arr/ArrHistory.tsx";
import {BlocklistList} from "../components/arr/ArrBlocklist.tsx";
import ManualImportModal from "../components/arr/ManualImportModal.tsx";
import {useServiceUrls} from "@playarr/core";
import {ARR_NAME, type ArrService, arrPoster, type WantedList} from "@playarr/core";
import {formatFileSize, formatTimestamp, plexImage} from "../lib/utils.ts";
import {useAuth} from "../providers/AuthProvider.tsx";
import type {ArrQueueItem, PlexNowPlaying, RadarrWantedMovie, SonarrWantedEpisode} from "@playarr/core";

export type ActivityTab = "watching" | "server" | "queue" | "history" | "blocklist" | WantedList;
type Source = "all" | ArrService;

const episodeCode = (season?: number, episode?: number) =>
    `S${String(season ?? 0).padStart(2, "0")}E${String(episode ?? 0).padStart(2, "0")}`;

function Poster({src, wide = false}: { src?: string; wide?: boolean }) {
    return (
        <div className={`${wide ? "w-20 aspect-video" : "w-11 aspect-[2/3]"} shrink-0 rounded-medium overflow-hidden bg-content2 flex items-center justify-center`}>
            {src
                ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" className="w-full h-full object-cover"/>
                : <Icon icon="mdi:filmstrip" width="18" className="text-default-400"/>}
        </div>
    );
}

function EmptyState({icon, title, text}: { icon: string; title: string; text?: string }) {
    return (
        <div className="flex flex-col items-center text-center py-16 gap-2">
            <Icon icon={icon} width="40" className="text-default-400"/>
            <p className="font-semibold">{title}</p>
            {text && <p className="text-sm text-default-500 max-w-md">{text}</p>}
        </div>
    );
}

/* Queue ─────────────────────────────────────────────────────────────────── */

interface QueueEntry {
    svc: ArrService;
    item: ArrQueueItem;
}

/** A short status and its colour, from the arr's status fields. */
function queueStatus(item: ArrQueueItem): { label: string; color: "primary" | "warning" | "danger" | "default" | "success" } {
    const state = item.trackedDownloadState;
    if (item.status === "delay") return {label: "Delayed", color: "default"};
    if (state === "importBlocked") return {label: "Import blocked", color: "danger"};
    if (state === "importPending") return {label: "Waiting to import", color: "warning"};
    if (state === "importing") return {label: "Importing", color: "success"};
    if (state === "failedPending" || state === "failed" || item.status === "failed") return {label: "Failed", color: "danger"};
    if (item.status === "paused") return {label: "Paused", color: "default"};
    if (item.status === "queued") return {label: "Queued", color: "default"};
    if (item.status === "completed") return {label: "Completed", color: "success"};
    if (item.status === "downloadClientUnavailable") return {label: "Client unavailable", color: "danger"};
    if (item.trackedDownloadStatus === "warning") return {label: "Warning", color: "warning"};
    return {label: "Downloading", color: "primary"};
}

function queueTitle({svc, item}: QueueEntry): { title: string; sub: string; poster?: string } {
    if (svc === "sonarr") {
        const ep = item.episode;
        return {
            title: item.series?.title ?? item.title,
            sub: ep ? `${episodeCode(ep.seasonNumber, ep.episodeNumber)} · ${ep.title}` : item.title,
            poster: arrPoster(item.series?.images),
        };
    }
    return {
        title: item.movie?.title ?? item.title,
        sub: item.movie?.year ? String(item.movie.year) : item.title,
        poster: arrPoster(item.movie?.images),
    };
}

function RemoveQueueModal({entry, onClose}: { entry: QueueEntry; onClose: () => void }) {
    const {remove} = useQueueActions(entry.svc);
    const [fromClient, setFromClient] = useState(true);
    const [blocklist, setBlocklist] = useState(false);
    const [replace, setReplace] = useState(true);
    const {title, sub} = queueTitle(entry);
    const name = ARR_NAME[entry.svc];
    const option = (id: string, label: string, hint: string, value: boolean, set: (v: boolean) => void) => (
        <div className="flex items-start justify-between gap-4 py-2">
            <div className="min-w-0">
                <label htmlFor={id} className="text-sm font-medium">{label}</label>
                <p className="text-xs text-default-500">{hint}</p>
            </div>
            <Switch id={id} aria-label={label} isSelected={value} onValueChange={set} size="sm"/>
        </div>
    );

    return (
        <Modal isOpen onClose={onClose} size="md" backdrop="blur">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5">
                    Remove from queue?
                    <span className="text-sm font-normal text-default-500 truncate">{title} · {sub}</span>
                </ModalHeader>
                <ModalBody className="gap-0">
                    {option("queue-remove-client", "Remove from download client",
                        `Deletes the download and its data from ${entry.item.downloadClient ?? "the client"}.`, fromClient, setFromClient)}
                    {option("queue-blocklist", "Blocklist the release", `${name} won't grab this release again.`, blocklist, setBlocklist)}
                    {blocklist && option("queue-replace", "Search for a replacement", `${name} looks for another release right away.`, replace, setReplace)}
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button
                        color="danger"
                        isLoading={remove.isPending}
                        onPress={() => remove.mutate(
                            {id: entry.item.id, title, opts: {removeFromClient: fromClient, blocklist, skipRedownload: !blocklist || !replace}},
                            {onSuccess: onClose},
                        )}
                    >
                        Remove
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function QueueRow({entry, canManage, serviceUrl, onRemove, onManualImport}: { entry: QueueEntry; canManage: boolean; serviceUrl?: string; onRemove: () => void; onManualImport: () => void }) {
    const {item, svc} = entry;
    const {grab} = useQueueActions(svc);
    const {title, sub, poster} = queueTitle(entry);
    const status = queueStatus(item);
    const done = item.size > 0 ? Math.max(0, Math.min(100, ((item.size - item.sizeleft) / item.size) * 100)) : 0;
    const messages = [
        ...(item.statusMessages ?? []).flatMap(m => m.messages.length ? m.messages : [m.title]),
        ...(item.errorMessage ? [item.errorMessage] : []),
    ].filter((m, i, all) => m && all.indexOf(m) === i);
    const stuck = item.trackedDownloadState === "importBlocked" || item.trackedDownloadState === "importPending";
    const warnTone = status.color === "danger" ? "text-danger" : "text-warning";

    return (
        <div className="rounded-large bg-content1/60 ring-1 ring-white/5 p-3">
            <div className="flex items-center gap-3">
                <Poster src={poster}/>
                <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                        <p className="font-semibold truncate">{title}</p>
                        <Chip size="sm" variant="flat" color={status.color} className="shrink-0">{status.label}</Chip>
                    </div>
                    <p className="text-sm text-default-500 truncate">{sub}</p>
                    <div className="flex items-center gap-3 mt-2">
                        <Progress
                            aria-label={`${title} progress`}
                            size="sm"
                            value={done}
                            color={status.color === "danger" ? "danger" : status.color === "warning" ? "warning" : "primary"}
                            className="flex-1 max-w-md"
                        />
                        <span className="text-xs text-default-500 tabular-nums shrink-0">
                            {Math.round(done)}%
                            {item.size > 0 && <span className="hidden sm:inline"> · {formatFileSize(item.size - item.sizeleft)} of {formatFileSize(item.size)}</span>}
                            {item.timeleft && item.timeleft !== "00:00:00" && ` · ${item.timeleft} left`}
                        </span>
                    </div>
                </div>
                <div className="hidden md:flex flex-col items-end gap-1 shrink-0 text-xs text-default-500 w-40">
                    {item.quality?.quality?.name && <Chip size="sm" variant="bordered">{item.quality.quality.name}</Chip>}
                    <span className="truncate max-w-full">{item.downloadClient ?? item.protocol}</span>
                </div>
                {canManage && (
                    <Dropdown placement="bottom-end">
                        <DropdownTrigger>
                            <Button isIconOnly size="sm" variant="light" radius="full" aria-label={`Actions for ${title}`} className="shrink-0">
                                <Icon icon="mdi:dots-vertical" width="20"/>
                            </Button>
                        </DropdownTrigger>
                        <DropdownMenu
                            aria-label="Queue actions"
                            disabledKeys={item.status === "delay" ? [] : ["grab"]}
                            onAction={(key) => {
                                if (key === "grab") grab.mutate({id: item.id, title});
                                if (key === "remove") onRemove();
                                if (key === "open" && serviceUrl) window.open(`${serviceUrl}/activity/queue`, "_blank");
                                if (key === "import") onManualImport();
                            }}
                        >
                            <DropdownItem key="grab" startContent={<Icon icon="mdi:download" width="18"/>} description="Skip the delay profile and download now">
                                Grab now
                            </DropdownItem>
                            {item.downloadId ? (
                                <DropdownItem key="import" startContent={<Icon icon="mdi:file-import-outline" width="18"/>}
                                              description={stuck ? "Choose what each file is and import it" : "Import finished files by hand"}>
                                    Manual import…
                                </DropdownItem>
                            ) : null}
                            {serviceUrl ? (
                                <DropdownItem key="open" startContent={<Icon icon="mdi:open-in-new" width="18"/>}>
                                    Open in {ARR_NAME[svc]}
                                </DropdownItem>
                            ) : null}
                            <DropdownItem key="remove" className="text-danger" color="danger" startContent={<Icon icon="mdi:close-circle-outline" width="18"/>}>
                                Remove…
                            </DropdownItem>
                        </DropdownMenu>
                    </Dropdown>
                )}
            </div>
            {messages.length > 0 && (
                <ul className={`mt-2 ml-14 flex flex-col gap-0.5 text-xs ${warnTone}`}>
                    {messages.slice(0, 4).map(m => (
                        <li key={m} className="flex gap-1.5">
                            <Icon icon="mdi:alert-circle-outline" width="14" className="shrink-0 mt-px"/>
                            <span className="break-words min-w-0">{m}</span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

function QueueTab({sources, source, canManage, urls}: { sources: ArrService[]; source: Source; canManage: boolean; urls: Partial<Record<ArrService, string>> }) {
    const sonarr = useArrQueue("sonarr", sources.includes("sonarr"));
    const radarr = useArrQueue("radarr", sources.includes("radarr"));
    const [removing, setRemoving] = useState<QueueEntry | null>(null);
    const [importing, setImporting] = useState<{ svc: ArrService; downloadId?: string; title?: string } | null>(null);

    const entries: QueueEntry[] = useMemo(() => [
        ...(source !== "radarr" ? (sonarr.data?.records ?? []).map(item => ({svc: "sonarr" as const, item})) : []),
        ...(source !== "sonarr" ? (radarr.data?.records ?? []).map(item => ({svc: "radarr" as const, item})) : []),
    ], [sonarr.data, radarr.data, source]);

    const loading = (sources.includes("sonarr") && sonarr.isLoading) || (sources.includes("radarr") && radarr.isLoading);
    const failed = [sonarr.isError && "Sonarr", radarr.isError && "Radarr"].filter(Boolean);

    return (
        <div className="flex flex-col gap-2">
            {canManage && (
                <div className="flex justify-end -mt-1 mb-1">
                    <Dropdown placement="bottom-end">
                        <DropdownTrigger>
                            <Button size="sm" variant="flat" startContent={<Icon icon="mdi:folder-arrow-down-outline" width="16"/>}>
                                Import from a folder
                            </Button>
                        </DropdownTrigger>
                        <DropdownMenu aria-label="Import with" onAction={(k) => setImporting({svc: k as ArrService})}>
                            {sources.map(svc => (
                                <DropdownItem key={svc} startContent={<Icon icon={svc === "sonarr" ? "mdi:television" : "mdi:movie-open"} width="18"/>}>
                                    {svc === "sonarr" ? "TV episodes with Sonarr" : "Movies with Radarr"}
                                </DropdownItem>
                            ))}
                        </DropdownMenu>
                    </Dropdown>
                </div>
            )}
            {failed.length > 0 && (
                <p className="text-sm text-danger flex items-center gap-1.5">
                    <Icon icon="mdi:lan-disconnect" width="16"/>
                    Could not reach {failed.join(" or ")}.
                </p>
            )}
            {loading ? (
                <div className="flex justify-center py-16"><Spinner/></div>
            ) : entries.length === 0 ? (
                <EmptyState icon="mdi:tray-arrow-down" title="Nothing downloading" text="Grabbed releases show up here until they are imported."/>
            ) : entries.map(entry => (
                <QueueRow
                    key={`${entry.svc}-${entry.item.id}`}
                    entry={entry}
                    canManage={canManage}
                    serviceUrl={urls[entry.svc]}
                    onRemove={() => setRemoving(entry)}
                    onManualImport={() => setImporting({svc: entry.svc, downloadId: entry.item.downloadId, title: entry.item.title})}
                />
            ))}
            {removing && <RemoveQueueModal entry={removing} onClose={() => setRemoving(null)}/>}
            {importing && (
                <ManualImportModal svc={importing.svc} downloadId={importing.downloadId} title={importing.title}
                                   onClose={() => setImporting(null)}/>
            )}
        </div>
    );
}

/* Wanted ────────────────────────────────────────────────────────────────── */

const PAGE_SIZE = 25;

interface WantedRow {
    id: number;
    title: string;
    sub: string;
    date?: string | null;
    poster?: string;
    quality?: string;
}

function wantedRow(svc: ArrService, record: SonarrWantedEpisode | RadarrWantedMovie): WantedRow {
    if (svc === "sonarr") {
        const ep = record as SonarrWantedEpisode;
        return {
            id: ep.id,
            title: ep.series?.title ?? "",
            sub: `${episodeCode(ep.seasonNumber, ep.episodeNumber)} · ${ep.title}`,
            date: ep.airDateUtc,
            poster: arrPoster(ep.series?.images),
            quality: ep.episodeFile?.quality?.quality?.name,
        };
    }
    const movie = record as RadarrWantedMovie;
    return {
        id: movie.id,
        title: movie.title,
        sub: movie.year ? String(movie.year) : "",
        poster: arrPoster(movie.images),
        quality: movie.movieFile?.quality?.quality?.name,
    };
}

function formatDate(iso?: string | null): string | undefined {
    if (!iso) return undefined;
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? undefined : d.toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"});
}

function WantedTab({svc, list, canSearch, canSearchAll}: { svc: ArrService; list: WantedList; canSearch: boolean; canSearchAll: boolean }) {
    const [page, setPage] = useState(1);
    const [monitored, setMonitored] = useState(true);
    const [selected, setSelected] = useState<Set<number>>(new Set());
    const [confirmAll, setConfirmAll] = useState(false);
    const {data, isLoading, isError, error, isPlaceholderData} = useWanted(svc, list, page, PAGE_SIZE, monitored);
    const search = useWantedSearch(svc);
    const rows = (data?.records ?? []).map(r => wantedRow(svc, r));
    const total = data?.totalRecords ?? 0;
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    // The last page can empty as files arrive
    useEffect(() => {
        if (data && !isPlaceholderData && page > pages) setPage(pages);
    }, [data, isPlaceholderData, page, pages]);
    const allOnPage = rows.length > 0 && rows.every(r => selected.has(r.id));
    const noun = svc === "sonarr" ? "episodes" : "movies";

    const toggle = (id: number) => setSelected(s => {
        const next = new Set(s);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
                {canSearch && (
                    <Checkbox
                        aria-label="Select all on this page"
                        isSelected={allOnPage}
                        isIndeterminate={!allOnPage && rows.some(r => selected.has(r.id))}
                        onValueChange={(on) => setSelected(s => {
                            const next = new Set(s);
                            rows.forEach(r => on ? next.add(r.id) : next.delete(r.id));
                            return next;
                        })}
                    />
                )}
                <p className="text-sm text-default-500">
                    {isLoading ? "Loading…" : `${total.toLocaleString()} ${noun}`}
                    {selected.size > 0 && ` · ${selected.size} selected`}
                </p>
                <Switch size="sm" isSelected={monitored} onValueChange={(v) => {
                    setMonitored(v);
                    setPage(1);
                    setSelected(new Set());
                }}>
                    <span className="text-sm">Monitored only</span>
                </Switch>
                <div className="flex gap-2 ml-auto">
                    {canSearch && (
                        <Button
                            size="sm"
                            variant="flat"
                            color="primary"
                            isDisabled={selected.size === 0}
                            isLoading={search.items.isPending}
                            startContent={<Icon icon="mdi:magnify" width="16"/>}
                            onPress={() => search.items.mutate([...selected], {onSuccess: () => setSelected(new Set())})}
                        >
                            Search selected
                        </Button>
                    )}
                    {canSearchAll && (
                        <Button size="sm" variant="flat" isDisabled={total === 0} onPress={() => setConfirmAll(true)}
                                startContent={<Icon icon="mdi:magnify-expand" width="16"/>}>
                            Search all
                        </Button>
                    )}
                </div>
            </div>

            {isLoading ? (
                <div className="flex justify-center py-16"><Spinner/></div>
            ) : isError ? (
                <EmptyState
                    icon="mdi:alert-circle-outline"
                    title={`Could not load the list from ${ARR_NAME[svc]}`}
                    text={svc === "radarr" && error instanceof Error && /not found/i.test(error.message)
                        ? "Wanted lists need Radarr 5 or later."
                        : error instanceof Error ? error.message : undefined}
                />
            ) : rows.length === 0 ? (
                <EmptyState
                    icon={list === "missing" ? "mdi:check-all" : "mdi:star-check-outline"}
                    title={list === "missing" ? `No missing ${noun}` : `Every ${noun.slice(0, -1)} meets its cutoff`}
                    text={monitored ? `Only monitored ${noun} are counted.` : undefined}
                />
            ) : (
                <div className={`flex flex-col gap-1 transition-opacity ${isPlaceholderData ? "opacity-60" : ""}`}>
                    {rows.map(row => (
                        <div key={row.id} className="flex items-center gap-3 rounded-large px-2 py-2 hover:bg-white/5">
                            {canSearch && (
                                <Checkbox aria-label={`Select ${row.title} ${row.sub}`} isSelected={selected.has(row.id)} onValueChange={() => toggle(row.id)}/>
                            )}
                            <Poster src={row.poster}/>
                            <div className="flex-1 min-w-0">
                                <p className="font-semibold truncate">{row.title}</p>
                                <p className="text-sm text-default-500 truncate">{row.sub}</p>
                            </div>
                            {row.quality && <Chip size="sm" variant="bordered" className="hidden sm:flex">{row.quality}</Chip>}
                            {formatDate(row.date) && (
                                <span className="hidden md:block text-xs text-default-500 w-28 text-right tabular-nums">{formatDate(row.date)}</span>
                            )}
                            {canSearch && (
                                <Tooltip content="Search now" delay={300} closeDelay={0}>
                                    <Button isIconOnly size="sm" variant="light" radius="full" aria-label={`Search for ${row.title} ${row.sub}`}
                                            onPress={() => search.items.mutate([row.id])}>
                                        <Icon icon="mdi:magnify" width="18"/>
                                    </Button>
                                </Tooltip>
                            )}
                        </div>
                    ))}
                </div>
            )}

            {pages > 1 && (
                <div className="flex justify-center pt-2">
                    <Pagination total={pages} page={page} onChange={setPage} size="sm" showControls isCompact/>
                </div>
            )}

            <Modal isOpen={confirmAll} onClose={() => setConfirmAll(false)} size="sm" backdrop="blur">
                <ModalContent>
                    <ModalHeader>Search all {total.toLocaleString()} {noun}?</ModalHeader>
                    <ModalBody>
                        <p className="text-sm text-default-500">
                            {ARR_NAME[svc]} searches your indexers for every {list === "missing" ? "missing" : "below-cutoff"} {noun.slice(0, -1)}.
                            On a long list this can take a while and use a lot of indexer API calls.
                        </p>
                    </ModalBody>
                    <ModalFooter>
                        <Button variant="light" onPress={() => setConfirmAll(false)}>Cancel</Button>
                        <Button color="primary" isLoading={search.all.isPending}
                                onPress={() => search.all.mutate(list, {onSuccess: () => setConfirmAll(false)})}>
                            Search all
                        </Button>
                    </ModalFooter>
                </ModalContent>
            </Modal>
        </div>
    );
}

/* Now playing ───────────────────────────────────────────────────────────── */

const DECISION: Record<PlexNowPlaying["decision"], { label: string; color: "success" | "primary" | "warning" }> = {
    directplay: {label: "Direct play", color: "success"},
    copy: {label: "Direct stream", color: "primary"},
    transcode: {label: "Transcode", color: "warning"},
};

function StopStreamModal({s, onClose}: { s: PlexNowPlaying; onClose: () => void }) {
    const terminate = useTerminateSession();
    const [reason, setReason] = useState("The server owner stopped this stream.");
    return (
        <Modal isOpen onClose={onClose} size="md" backdrop="blur">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5">
                    Stop {s.user}'s stream?
                    <span className="text-sm font-normal text-default-500 truncate">
                        {s.type === "episode" ? `${s.grandparentTitle} · ${s.title}` : s.title} on {s.player}
                    </span>
                </ModalHeader>
                <ModalBody>
                    <Input id="stop-stream-reason" label="Message shown to the viewer" labelPlacement="outside" value={reason}
                           onValueChange={setReason} maxLength={200}/>
                    <p className="text-xs text-default-500">Stopping streams needs Plex Pass on the server.</p>
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="danger" isLoading={terminate.isPending} isDisabled={!s.sessionId}
                            startContent={terminate.isPending ? undefined : <Icon icon="mdi:stop" width="18"/>}
                            onPress={() => s.sessionId && terminate.mutate({sessionId: s.sessionId, reason, user: s.user}, {onSuccess: onClose})}>
                        Stop stream
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

function SessionCard({s, canStop}: { s: PlexNowPlaying; canStop: boolean }) {
    const [stopping, setStopping] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const isEpisode = s.type === "episode";
    const title = isEpisode ? s.grandparentTitle ?? s.title : s.title;
    const sub = isEpisode
        ? `${episodeCode(s.parentIndex ?? 0, s.index ?? 0)} · ${s.title}`
        : s.year ? String(s.year) : s.type;
    const done = s.duration > 0 ? Math.min(100, (s.viewOffset / s.duration) * 100) : 0;
    const decision = DECISION[s.decision] ?? DECISION.directplay;
    const stateIcon = s.state === "paused" ? "mdi:pause" : s.state === "buffering" ? "mdi:loading" : "mdi:play";

    return (
        <div className="rounded-large bg-content1/60 ring-1 ring-white/5 min-w-0 self-start">
        <div className="flex gap-3 p-3 min-w-0">
            <Link to={`/detail/${s.ratingKey}`} className="shrink-0">
                <div className="w-16 aspect-[2/3] rounded-medium overflow-hidden bg-content2 flex items-center justify-center">
                    {s.thumb
                        ? <img src={plexImage(s.thumb, 160, 240)} alt="" loading="lazy" className="w-full h-full object-cover"/>
                        : <Icon icon="mdi:filmstrip" width="20" className="text-default-400"/>}
                </div>
            </Link>
            <div className="flex-1 min-w-0 flex flex-col">
                <div className="flex items-start gap-2 min-w-0">
                    <Link to={`/detail/${s.ratingKey}`} className="font-semibold truncate hover:underline flex-1 min-w-0">{title}</Link>
                    {canStop && s.sessionId && (
                        <Tooltip content="Stop stream" delay={300} closeDelay={0}>
                            <Button isIconOnly size="sm" variant="light" radius="full" className="-mt-1 -mr-1 shrink-0"
                                    aria-label={`Stop ${s.user}'s stream`} onPress={() => setStopping(true)}>
                                <Icon icon="mdi:stop-circle-outline" width="20"/>
                            </Button>
                        </Tooltip>
                    )}
                </div>
                <p className="text-sm text-default-500 truncate">{sub}</p>
                <div className="flex items-center gap-2 mt-1.5 min-w-0 text-sm">
                    {s.userThumb
                        ? <img src={s.userThumb} alt="" referrerPolicy="no-referrer" className="w-5 h-5 rounded-full shrink-0"/>
                        : <span className="w-5 h-5 rounded-full bg-content3 text-[10px] flex items-center justify-center shrink-0">{s.user.slice(0, 1).toUpperCase()}</span>}
                    <span className="truncate">{s.user}</span>
                    <span className="text-default-500 truncate">· {s.player}{s.product && s.product !== s.player ? ` (${s.product})` : ""}</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 mt-2">
                    <Chip size="sm" variant="flat" color={decision.color}>{decision.label}</Chip>
                    <Chip size="sm" variant="flat" startContent={<Icon icon={s.local ? "mdi:home-outline" : "mdi:web"} width="14" className="ml-1"/>}>
                        {s.local ? "Local" : "Remote"}{s.bandwidthKbps ? ` · ${(s.bandwidthKbps / 1000).toFixed(1)} Mbps` : ""}
                    </Chip>
                </div>
                <div className="flex items-center gap-2 mt-auto pt-2">
                    <Icon icon={stateIcon} width="16" className={s.state === "paused" ? "text-default-500" : "text-primary"} aria-label={s.state}/>
                    <Progress aria-label={`${title} progress`} size="sm" value={done} color={s.state === "paused" ? "default" : "primary"} className="flex-1"/>
                    <span className="text-xs text-default-500 tabular-nums shrink-0">
                        {formatTimestamp(s.viewOffset)}{s.duration > 0 && ` / ${formatTimestamp(s.duration)}`}
                    </span>
                </div>
            </div>
        </div>
            <button type="button" onClick={() => setExpanded(e => !e)} aria-expanded={expanded}
                    aria-controls={`session-${s.sessionKey}-details`}
                    className="w-full flex items-center justify-between gap-2 px-3 py-2 border-t border-white/5 text-xs font-medium text-default-500 hover:text-foreground hover:bg-white/[0.03] rounded-b-large focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">
                <span>{expanded ? "Less info" : "More info"}</span>
                <Icon icon="mdi:chevron-down" width="18" className={`transition-transform motion-reduce:transition-none ${expanded ? "rotate-180" : ""}`}/>
            </button>
            {expanded && (
                <div id={`session-${s.sessionKey}-details`} className="px-3 pb-3 pt-1">
                    <SessionDetails s={s}/>
                </div>
            )}
            {stopping && <StopStreamModal s={s} onClose={() => setStopping(false)}/>}
        </div>
    );
}

function NowPlayingTab({canStop}: { canStop: boolean }) {
    const {data: sessions = [], isLoading, isError} = useNowPlaying(true, 5000);
    const {data: rooms = []} = useWatchPartyRooms();
    if (isLoading) return <div className="flex justify-center py-16"><Spinner/></div>;
    if (isError) return <EmptyState icon="mdi:lan-disconnect" title="Could not reach Plex"/>;
    return (
        <div className="flex flex-col gap-8">
            {sessions.length === 0 ? (
                <EmptyState icon="mdi:television-off" title="Nobody is watching" text="Streams on your Plex server show up here as they start."/>
            ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-3 items-start">
                    {sessions.map(s => <SessionCard key={s.sessionKey} s={s} canStop={canStop}/>)}
                </div>
            )}
            {rooms.length > 0 && <WatchPartyRooms rooms={rooms}/>}
        </div>
    );
}

/* Page ──────────────────────────────────────────────────────────────────── */

/** One Activity section of the Server area: now playing, server resources,
 *  the download queue, history or a Wanted list. The Server page checks the
 *  permission for the section before showing it. */
export default function Activity({tab}: { tab: ActivityTab }) {
    const {can} = useAuth();
    const canManageArr = can("arr.manage");
    const {data: urls, isLoading} = useServiceUrls();
    const [params, setParams] = useSearchParams();
    const sources = ([urls?.sonarr_url && "sonarr", urls?.radarr_url && "radarr"].filter(Boolean)) as ArrService[];

    const arrTab = tab !== "watching" && tab !== "server";
    const rawSource = params.get("source") as Source | null;
    // The Wanted lists come from one arr at a time; the queue can show both.
    const source: Source = tab === "queue"
        ? (rawSource && (rawSource === "all" || sources.includes(rawSource)) ? rawSource : "all")
        : (rawSource && rawSource !== "all" && sources.includes(rawSource) ? rawSource : sources[0] ?? "sonarr");
    const setSource = (next: Source) => {
        const p = new URLSearchParams(params);
        p.set("source", next);
        setParams(p, {replace: true});
    };

    const sourceOptions: { key: Source; label: string; icon: string }[] = [
        ...(tab === "queue" && sources.length > 1 ? [{key: "all" as const, label: "All", icon: "mdi:view-list"}] : []),
        ...(sources.includes("sonarr") ? [{key: "sonarr" as const, label: "TV", icon: "mdi:television"}] : []),
        ...(sources.includes("radarr") ? [{key: "radarr" as const, label: "Movies", icon: "mdi:movie-open"}] : []),
    ];

    if (tab === "watching") return <NowPlayingTab canStop={can("streams.terminate")}/>;
    if (tab === "server") return <ServerStats/>;
    if (isLoading) return <div className="flex justify-center py-16"><Spinner/></div>;
    if (sources.length === 0) {
        return <EmptyState icon="mdi:connection" title="Sonarr and Radarr aren't set up"
                           text={can("settings.manage") ? "Add them under Settings to see their downloads here." : "The server owner hasn't connected Sonarr or Radarr yet."}/>;
    }
    return (
        <>
            {arrTab && sourceOptions.length > 1 && (
                <Tabs aria-label="Source" size="sm" radius="full" className="mb-4" selectedKey={source} onSelectionChange={(k) => setSource(k as Source)}>
                    {sourceOptions.map(o => (
                        <Tab key={o.key} title={<span className="flex items-center gap-1.5"><Icon icon={o.icon} width="16"/>{o.label}</span>}/>
                    ))}
                </Tabs>
            )}
            {tab === "queue" ? (
                <QueueTab sources={sources} source={source} canManage={canManageArr}
                          urls={{sonarr: urls?.sonarr_url || undefined, radarr: urls?.radarr_url || undefined}}/>
            ) : source === "all" ? null : tab === "history" ? (
                <HistoryList key={source} svc={source} canManage={canManageArr}/>
            ) : tab === "blocklist" ? (
                <BlocklistList key={source} svc={source} canManage={canManageArr}/>
            ) : (
                <WantedTab key={`${source}-${tab}`} svc={source} list={tab} canSearch={canManageArr} canSearchAll={canManageArr}/>
            )}
            {!canManageArr && tab === "queue" && (
                <p className="text-xs text-default-500 mt-4">Your role can't remove or grab downloads. <Link to="/calendar" className="text-primary">See what's coming up</Link></p>
            )}
        </>
    );
}
