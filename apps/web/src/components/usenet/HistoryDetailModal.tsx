import {Button, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {format} from "date-fns";
import type {ReactNode} from "react";
import {useUsenetAction, useUsenetHistoryItem, useUsenetStats} from "../../hooks/useUsenet.ts";
import {formatEta, type UsenetHistoryItem, usenetApi} from "../../lib/usenet.ts";
import {formatFileSize, formatSpeed} from "../../lib/utils.ts";
import {ReleaseTitle} from "../downloads/DownloadsModal.tsx";
import PostLog from "./PostLog.tsx";

function Fact({label, children}: { label: string; children: ReactNode }) {
    return (
        <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-default-400">{label}</p>
            <div className="text-sm break-words">{children}</div>
        </div>
    );
}

/** A finished job: how its download went, what was done to it, and ways to have another go. */
export default function HistoryDetailModal({item: listed, canManage, onClose}: {
    item: UsenetHistoryItem | null; canManage: boolean; onClose: () => void;
}) {
    const {data} = useUsenetHistoryItem(listed?.id ?? null);
    const {data: stats} = useUsenetStats(!!listed);
    const again = useUsenetAction((i: UsenetHistoryItem) => usenetApi.reprocess(i.id), i => (i.can_run_script ? "Running the script" : `Working on ${i.name} again`));
    const retry = useUsenetAction((i: UsenetHistoryItem) => usenetApi.retry(i.id), i => `Retrying ${i.name}`);
    const item = data ?? listed;
    if (!item) return null;
    const received = Object.values(item.servers).reduce((a, b) => a + b, 0);
    const name = (id: string) => stats?.servers.find(s => s.id === id)?.name || "Removed or switched off server";
    return (
        <Modal isOpen onClose={onClose} size="2xl" scrollBehavior="inside" backdrop="blur">
            <ModalContent>
                <ModalHeader className="pr-12"><ReleaseTitle name={item.name}/></ModalHeader>
                <ModalBody className="gap-5 pb-5">
                    {item.fail_message && (
                        <div className="flex gap-2 p-3 rounded-xl bg-danger/10 text-danger text-sm">
                            <Icon icon="mdi:alert-circle-outline" width="18" className="shrink-0 mt-0.5"/>{item.fail_message}
                        </div>
                    )}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        <Fact label="Size">{formatFileSize(item.size)}</Fact>
                        <Fact label="Download time">{item.download_secs ? formatEta(item.download_secs) : "–"}</Fact>
                        <Fact label="Average speed">{item.download_secs ? formatSpeed((received || item.downloaded) / item.download_secs) : "–"}</Fact>
                        <Fact label="Missing articles">{item.missing_articles.toLocaleString()}</Fact>
                        <Fact label="Category">{item.category || "Default"}</Fact>
                        <Fact label="Added">{format(new Date(item.added_at * 1000), "PP p")}</Fact>
                        <Fact label={item.status === "failed" ? "Failed" : "Finished"}>{item.completed_at ? format(new Date(item.completed_at * 1000), "PP p") : "–"}</Fact>
                    </div>
                    {received > 0 && (
                        <Fact label={Object.keys(item.servers).length > 1 ? "News servers" : "News server"}>
                            <ul>
                                {Object.entries(item.servers).sort((a, b) => b[1] - a[1]).map(([id, bytes]) => (
                                    <li key={id} className="flex gap-3"><span className="truncate">{name(id)}</span>
                                        <span className="text-default-500 tabular-nums ml-auto shrink-0">{formatFileSize(bytes)}</span></li>
                                ))}
                            </ul>
                        </Fact>
                    )}
                    {item.storage && <Fact label="Folder"><span className="font-mono text-xs">{item.storage}</span></Fact>}
                    {item.post_log.length > 0 && <div><p className="text-sm font-semibold mb-2">Log</p><PostLog steps={item.post_log}/></div>}
                </ModalBody>
                {canManage && (item.can_retry || item.can_reprocess || item.can_run_script) && (
                    <ModalFooter>
                        {item.can_retry && (
                            <Button variant="light" isLoading={retry.isPending} onPress={() => retry.mutate(item, {onSuccess: onClose})}>Download again</Button>
                        )}
                        {item.can_run_script
                            ? <Button variant="flat" isLoading={again.isPending} onPress={() => again.mutate(item)}>Run the script again</Button>
                            : item.can_reprocess && (
                            <Button color="primary" isLoading={again.isPending} onPress={() => again.mutate(item, {onSuccess: onClose})}>Try again with these files</Button>
                        )}
                    </ModalFooter>
                )}
            </ModalContent>
        </Modal>
    );
}
