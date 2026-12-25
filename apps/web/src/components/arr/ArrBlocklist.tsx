import {useEffect, useState} from "react";
import {Button, Checkbox, Chip, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Pagination, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useArrBlocklist, useUnblock} from "../../hooks/useArr.ts";
import {ARR_NAME, type ArrService, arrPoster} from "@playarr/core";
import type {ArrBlocklistItem} from "@playarr/core";

const PAGE_SIZE = 25;

function describe(svc: ArrService, b: ArrBlocklistItem): { title: string; poster?: string } {
    if (svc === "sonarr") return {title: b.series?.title ?? "Unknown series", poster: arrPoster(b.series?.images)};
    return {
        title: b.movie ? `${b.movie.title}${b.movie.year ? ` (${b.movie.year})` : ""}` : "Unknown movie",
        poster: arrPoster(b.movie?.images),
    };
}

function when(iso: string): string {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, {month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit"});
}

/**
 * Releases Sonarr or Radarr won't grab again, newest first. People who may
 * manage the arrs can take them off, one at a time or a page's worth at once.
 */
export function BlocklistList({svc, canManage}: { svc: ArrService; canManage: boolean }) {
    const [page, setPage] = useState(1);
    const [selected, setSelected] = useState<Set<number>>(new Set());
    const [confirming, setConfirming] = useState<number[] | null>(null);
    const {data, isLoading, isError, error, isPlaceholderData} = useArrBlocklist(svc, page, PAGE_SIZE);
    const unblock = useUnblock(svc);
    const records = data?.records ?? [];
    const pages = Math.max(1, Math.ceil((data?.totalRecords ?? 0) / PAGE_SIZE));
    // Removing everything on the last page leaves it past the end
    useEffect(() => {
        if (data && !isPlaceholderData && page > pages) setPage(pages);
    }, [data, isPlaceholderData, page, pages]);
    const allOnPage = records.length > 0 && records.every(r => selected.has(r.id));
    const someOnPage = records.some(r => selected.has(r.id));

    const toggle = (id: number) => setSelected(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
    });
    const togglePage = () => setSelected(prev => {
        const next = new Set(prev);
        for (const r of records) {
            if (allOnPage) next.delete(r.id);
            else next.add(r.id);
        }
        return next;
    });
    const remove = (ids: number[]) => unblock.mutate(ids, {
        onSuccess: () => {
            setSelected(prev => new Set([...prev].filter(id => !ids.includes(id))));
            setConfirming(null);
        },
    });

    return (
        <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center gap-3 min-h-8">
                {canManage && records.length > 0 && (
                    <Checkbox size="sm" isSelected={allOnPage} isIndeterminate={someOnPage && !allOnPage} onValueChange={togglePage}
                              aria-label="Select every release on this page"/>
                )}
                {selected.size > 0 ? (
                    <>
                        <p className="text-sm font-medium">{selected.size} selected</p>
                        <Button size="sm" variant="flat" color="danger" startContent={<Icon icon="mdi:playlist-remove" width="16"/>}
                                onPress={() => setConfirming([...selected])}>
                            Remove from blocklist
                        </Button>
                        <Button size="sm" variant="light" onPress={() => setSelected(new Set())}>Clear selection</Button>
                    </>
                ) : (
                    data && <p className="text-sm text-default-500">{data.totalRecords.toLocaleString()} blocked {data.totalRecords === 1 ? "release" : "releases"}</p>
                )}
            </div>

            {isLoading ? (
                <div className="flex justify-center py-12"><Spinner/></div>
            ) : isError ? (
                <p className="text-sm text-danger py-6 text-center">
                    Could not load the {ARR_NAME[svc]} blocklist{error instanceof Error ? `: ${error.message}` : ""}
                </p>
            ) : records.length === 0 ? (
                <div className="flex flex-col items-center text-center py-12 gap-2">
                    <Icon icon="mdi:cancel" width="36" className="text-default-400"/>
                    <p className="font-semibold">Nothing is blocklisted</p>
                    <p className="text-sm text-default-500">Releases that fail, or that someone marks as failed, land here so {ARR_NAME[svc]} doesn't grab them again.</p>
                </div>
            ) : (
                <div className={`flex flex-col gap-1 transition-opacity ${isPlaceholderData ? "opacity-60" : ""}`}>
                    {records.map(b => {
                        const {title, poster} = describe(svc, b);
                        const isSelected = selected.has(b.id);
                        return (
                            <div key={b.id} className={`flex items-center gap-3 rounded-large px-2 py-2 ${isSelected ? "bg-primary/10" : "hover:bg-white/5"}`}>
                                {canManage && <Checkbox size="sm" isSelected={isSelected} onValueChange={() => toggle(b.id)} aria-label={`Select ${b.sourceTitle}`}/>}
                                <div className="w-9 aspect-[2/3] shrink-0 rounded-small overflow-hidden bg-content2 flex items-center justify-center">
                                    {poster
                                        ? <img src={poster} alt="" loading="lazy" referrerPolicy="no-referrer" className="w-full h-full object-cover"/>
                                        : <Icon icon="mdi:filmstrip" width="16" className="text-default-400"/>}
                                </div>
                                <div className="flex-1 min-w-0">
                                    <p className="text-sm font-semibold truncate">{title}</p>
                                    <p className="text-xs text-default-500 truncate" title={b.sourceTitle}>{b.sourceTitle}</p>
                                    <p className="text-xs text-default-400 truncate" title={b.message}>
                                        {[b.message, b.indexer].filter(Boolean).join(" · ")}
                                    </p>
                                </div>
                                {b.quality?.quality?.name && <Chip size="sm" variant="bordered" className="hidden sm:flex shrink-0">{b.quality.quality.name}</Chip>}
                                <span className="hidden md:block text-xs text-default-500 w-36 text-right tabular-nums shrink-0">{when(b.date)}</span>
                                {canManage && (
                                    <Button isIconOnly size="sm" variant="light" aria-label={`Remove ${b.sourceTitle} from the blocklist`}
                                            isLoading={unblock.isPending && unblock.variables?.length === 1 && unblock.variables[0] === b.id}
                                            onPress={() => remove([b.id])}>
                                        <Icon icon="mdi:close" width="18"/>
                                    </Button>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {pages > 1 && (
                <div className="flex justify-center pt-2">
                    <Pagination size="sm" total={pages} page={page} onChange={setPage} showControls/>
                </div>
            )}

            <Modal isOpen={!!confirming} onClose={() => setConfirming(null)} size="sm">
                <ModalContent>
                    <ModalHeader>Remove {confirming?.length} from the blocklist?</ModalHeader>
                    <ModalBody>
                        <p className="text-sm text-default-500">
                            {ARR_NAME[svc]} may grab {confirming?.length === 1 ? "this release" : "these releases"} again the next time it searches.
                        </p>
                    </ModalBody>
                    <ModalFooter>
                        <Button variant="light" onPress={() => setConfirming(null)}>Cancel</Button>
                        <Button color="danger" isLoading={unblock.isPending} onPress={() => confirming && remove(confirming)}>Remove</Button>
                    </ModalFooter>
                </ModalContent>
            </Modal>
        </div>
    );
}
