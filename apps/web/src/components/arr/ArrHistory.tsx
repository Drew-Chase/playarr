import {useState} from "react";
import {
    Button,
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
    Spinner,
    Tab,
    Tabs,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useArrHistory, useMarkFailed} from "../../hooks/useArr.ts";
import {ARR_NAME, type ArrService, arrPoster, type HistoryFilter} from "../../lib/arr.ts";
import type {ArrHistoryRecord} from "../../lib/types.ts";

type Tone = "primary" | "success" | "danger" | "default" | "warning";

const EVENTS: Record<string, { label: string; icon: string; color: Tone }> = {
    grabbed: {label: "Grabbed", icon: "mdi:download", color: "primary"},
    downloadFolderImported: {label: "Imported", icon: "mdi:check-circle-outline", color: "success"},
    seriesFolderImported: {label: "Imported", icon: "mdi:check-circle-outline", color: "success"},
    movieFolderImported: {label: "Imported", icon: "mdi:check-circle-outline", color: "success"},
    downloadFailed: {label: "Failed", icon: "mdi:alert-circle-outline", color: "danger"},
    episodeFileDeleted: {label: "Deleted", icon: "mdi:trash-can-outline", color: "default"},
    movieFileDeleted: {label: "Deleted", icon: "mdi:trash-can-outline", color: "default"},
    episodeFileRenamed: {label: "Renamed", icon: "mdi:rename-outline", color: "default"},
    movieFileRenamed: {label: "Renamed", icon: "mdi:rename-outline", color: "default"},
    downloadIgnored: {label: "Ignored", icon: "mdi:eye-off-outline", color: "warning"},
};

const FILTERS: { key: HistoryFilter; label: string }[] = [
    {key: "all", label: "All events"},
    {key: "grabbed", label: "Grabbed"},
    {key: "imported", label: "Imported"},
    {key: "failed", label: "Failed"},
];

const pad = (n: number) => String(n).padStart(2, "0");

function describe(svc: ArrService, r: ArrHistoryRecord): { title: string; sub?: string; poster?: string } {
    if (svc === "sonarr") {
        const ep = r.episode;
        return {
            title: r.series?.title ?? r.sourceTitle,
            sub: ep ? `S${pad(ep.seasonNumber)}E${pad(ep.episodeNumber)} · ${ep.title}` : undefined,
            poster: arrPoster(r.series?.images),
        };
    }
    return {
        title: r.movie ? `${r.movie.title}${r.movie.year ? ` (${r.movie.year})` : ""}` : r.sourceTitle,
        poster: arrPoster(r.movie?.images),
    };
}

/** The useful detail each event carries: where it came from or why it failed. */
function detail(r: ArrHistoryRecord): string | undefined {
    const d = r.data ?? {};
    if (r.eventType === "grabbed") return [d.indexer, d.downloadClientName ?? d.downloadClient].filter(Boolean).join(" → ") || undefined;
    if (r.eventType.endsWith("Imported")) return d.importedPath ? `→ ${d.importedPath}` : undefined;
    if (r.eventType === "downloadFailed") return d.message;
    if (r.eventType === "downloadIgnored") return d.message;
    if (r.eventType.endsWith("Deleted")) return d.reason ? `Reason: ${d.reason}` : undefined;
    return undefined;
}

function when(iso: string): string {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, {month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit"});
}

/**
 * Sonarr or Radarr history, newest first, optionally for one series or movie.
 * The owner can mark a grab as failed, which blocklists the release.
 */
export function HistoryList({svc, mediaId, canManage, showPosters = true}: {
    svc: ArrService;
    mediaId?: number;
    canManage: boolean;
    showPosters?: boolean;
}) {
    const [filter, setFilter] = useState<HistoryFilter>("all");
    const [page, setPage] = useState(1);
    const [failing, setFailing] = useState<{ record: ArrHistoryRecord; title: string } | null>(null);
    const pageSize = 25;
    const {data, isLoading, isError, error, isPlaceholderData} = useArrHistory(svc, page, pageSize, filter, mediaId);
    const markFailed = useMarkFailed(svc);
    const records = data?.records ?? [];
    const pages = Math.max(1, Math.ceil((data?.totalRecords ?? 0) / pageSize));

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3">
                <Tabs aria-label="Event type" size="sm" radius="full" selectedKey={filter}
                      onSelectionChange={(k) => {
                          setFilter(k as HistoryFilter);
                          setPage(1);
                      }}>
                    {FILTERS.map(f => <Tab key={f.key} title={f.label}/>)}
                </Tabs>
                {data && <p className="text-sm text-default-500">{data.totalRecords.toLocaleString()} events</p>}
            </div>

            {isLoading ? (
                <div className="flex justify-center py-12"><Spinner/></div>
            ) : isError ? (
                <p className="text-sm text-danger py-6 text-center">
                    Could not load {ARR_NAME[svc]} history{error instanceof Error ? `: ${error.message}` : ""}
                </p>
            ) : records.length === 0 ? (
                <div className="flex flex-col items-center text-center py-12 gap-2">
                    <Icon icon="mdi:history" width="36" className="text-default-400"/>
                    <p className="font-semibold">No {filter === "all" ? "" : `${FILTERS.find(f => f.key === filter)?.label.toLowerCase()} `}events yet</p>
                </div>
            ) : (
                <div className={`flex flex-col gap-1 transition-opacity ${isPlaceholderData ? "opacity-60" : ""}`}>
                    {records.map(r => {
                        const ev = EVENTS[r.eventType] ?? {label: r.eventType, icon: "mdi:information-outline", color: "default" as Tone};
                        const {title, sub, poster} = describe(svc, r);
                        const info = detail(r);
                        return (
                            <div key={r.id} className="flex items-center gap-3 rounded-large px-2 py-2 hover:bg-white/5">
                                {showPosters && (
                                    <div className="w-9 aspect-[2/3] shrink-0 rounded-small overflow-hidden bg-content2 flex items-center justify-center">
                                        {poster
                                            ? <img src={poster} alt="" loading="lazy" referrerPolicy="no-referrer" className="w-full h-full object-cover"/>
                                            : <Icon icon="mdi:filmstrip" width="16" className="text-default-400"/>}
                                    </div>
                                )}
                                <Chip size="sm" variant="flat" color={ev.color} className="shrink-0 w-24 justify-start"
                                      startContent={<Icon icon={ev.icon} width="14" className="ml-1"/>}>
                                    {ev.label}
                                </Chip>
                                <div className="flex-1 min-w-0">
                                    <p className="text-sm font-semibold truncate">{title}{sub && <span className="font-normal text-default-500"> · {sub}</span>}</p>
                                    <p className="text-xs text-default-500 truncate" title={r.sourceTitle}>{r.sourceTitle}</p>
                                    {info && <p className={`text-xs truncate ${r.eventType === "downloadFailed" ? "text-danger" : "text-default-400"}`} title={info}>{info}</p>}
                                </div>
                                {r.quality?.quality?.name && <Chip size="sm" variant="bordered" className="hidden sm:flex shrink-0">{r.quality.quality.name}</Chip>}
                                <span className="hidden md:block text-xs text-default-500 w-36 text-right tabular-nums shrink-0">{when(r.date)}</span>
                                {canManage && (
                                    r.eventType === "grabbed" ? (
                                        <Dropdown placement="bottom-end">
                                            <DropdownTrigger>
                                                <Button isIconOnly size="sm" variant="light" radius="full" aria-label={`Actions for ${title}`}>
                                                    <Icon icon="mdi:dots-vertical" width="18"/>
                                                </Button>
                                            </DropdownTrigger>
                                            <DropdownMenu aria-label="History actions" onAction={() => setFailing({record: r, title})}>
                                                <DropdownItem key="failed" className="text-danger" color="danger"
                                                              startContent={<Icon icon="mdi:close-octagon-outline" width="18"/>}
                                                              description="Blocklist this release and search again">
                                                    Mark as failed…
                                                </DropdownItem>
                                            </DropdownMenu>
                                        </Dropdown>
                                    ) : <span className="w-8 shrink-0"/>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {pages > 1 && (
                <div className="flex justify-center pt-1">
                    <Pagination total={pages} page={page} onChange={setPage} size="sm" showControls isCompact/>
                </div>
            )}

            <Modal isOpen={!!failing} onClose={() => setFailing(null)} size="md" backdrop="blur">
                <ModalContent>
                    <ModalHeader className="flex flex-col gap-0.5">
                        Mark as failed?
                        <span className="text-sm font-normal text-default-500 break-all">{failing?.record.sourceTitle}</span>
                    </ModalHeader>
                    <ModalBody>
                        <p className="text-sm text-default-500">
                            {ARR_NAME[svc]} blocklists this release, so it is never grabbed again, and searches for another
                            release of {failing?.title}.
                        </p>
                    </ModalBody>
                    <ModalFooter>
                        <Button variant="light" onPress={() => setFailing(null)}>Cancel</Button>
                        <Button color="danger" isLoading={markFailed.isPending}
                                onPress={() => failing && markFailed.mutate({id: failing.record.id, title: failing.title}, {onSuccess: () => setFailing(null)})}>
                            Mark as failed
                        </Button>
                    </ModalFooter>
                </ModalContent>
            </Modal>
        </div>
    );
}

/** History for one series or movie, opened from its detail page. */
export function HistoryModal({svc, mediaId, title, canManage, onClose}: {
    svc: ArrService;
    mediaId: number;
    title: string;
    canManage: boolean;
    onClose: () => void;
}) {
    return (
        <Modal isOpen onClose={onClose} size="4xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5">
                    History
                    <span className="text-sm font-normal text-default-500">{title} · {ARR_NAME[svc]}</span>
                </ModalHeader>
                <ModalBody className="pb-6">
                    <HistoryList svc={svc} mediaId={mediaId} canManage={canManage} showPosters={false}/>
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}
