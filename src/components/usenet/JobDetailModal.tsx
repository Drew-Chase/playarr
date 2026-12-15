import {Chip, Modal, ModalBody, ModalContent, ModalHeader, Progress, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {format} from "date-fns";
import {useUsenetJob} from "../../hooks/useUsenet.ts";
import {formatEta, type JobFile} from "../../lib/usenet.ts";
import {formatFileSize, formatSpeed} from "../../lib/utils.ts";
import {ReleaseTitle} from "../downloads/DownloadsModal.tsx";

function kindLabel(f: JobFile): string | null {
    if (f.kind.kind === "par2_index") return "par2 index";
    if (f.kind.kind === "par2_volume") return `par2 · ${f.kind.blocks} blocks`;
    return null;
}

function Fact({label, children}: { label: string; children: React.ReactNode }) {
    return (
        <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-default-400">{label}</p>
            <p className="text-sm truncate">{children}</p>
        </div>
    );
}

/** One job: its files and their articles, par2 progress and post-processing log. */
export default function JobDetailModal({id, onClose}: { id: string | null; onClose: () => void }) {
    const {data: job, isLoading, isError, error} = useUsenetJob(id);
    const missing = job?.files.reduce((n, f) => n + f.missing, 0) ?? 0;
    return (
        <Modal isOpen={!!id} onClose={onClose} size="3xl" scrollBehavior="inside" backdrop="blur">
            <ModalContent>
                <ModalHeader className="pr-12">{job ? <ReleaseTitle name={job.name}/> : "Download"}</ModalHeader>
                <ModalBody className="pb-6 gap-5">
                    {isLoading && <div className="flex justify-center py-10"><Spinner/></div>}
                    {isError && <p className="text-sm text-default-500">{(error as Error).message}</p>}
                    {job && (
                        <>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                                <Fact label="Status"><span className="capitalize">{job.status}</span></Fact>
                                <Fact label="Progress">{formatFileSize(job.downloaded)} / {formatFileSize(job.size)}</Fact>
                                <Fact label="Speed">{job.speed ? `${formatSpeed(job.speed)} · ${formatEta(job.eta) ?? "–"} left` : "–"}</Fact>
                                <Fact label="Category">{job.category || "Default"}</Fact>
                                <Fact label="Priority"><span className="capitalize">{job.priority}</span></Fact>
                                <Fact label="Added">{format(new Date(job.added_at * 1000), "PP p")}</Fact>
                                <Fact label="Missing articles">{missing}</Fact>
                                <Fact label="Source"><span className="capitalize">{job.source}</span></Fact>
                            </div>
                            {job.fail_message && (
                                <div className="flex gap-2 p-3 rounded-xl bg-danger/10 text-danger text-sm">
                                    <Icon icon="mdi:alert-circle-outline" width="18" className="shrink-0 mt-0.5"/>{job.fail_message}
                                </div>
                            )}
                            {job.par2 && (
                                <div className="p-3.5 rounded-xl bg-content2/50 flex flex-col gap-2">
                                    <div className="flex items-center justify-between text-sm">
                                        <span className="font-medium flex items-center gap-2">
                                            <Icon icon="mdi:shield-check-outline" width="18" className="text-sky-300"/>par2 · {job.par2.stage}
                                        </span>
                                        <span className="text-xs text-default-500">
                                            {job.par2.damaged_blocks} damaged / {job.par2.recovery_blocks} recovery blocks
                                        </span>
                                    </div>
                                    <Progress aria-label="par2 progress" size="sm" value={job.par2.progress} color="secondary"/>
                                    {job.par2.message && <p className="text-xs text-default-500">{job.par2.message}</p>}
                                </div>
                            )}
                            {job.post_log.length > 0 && (
                                <div>
                                    <p className="text-sm font-semibold mb-2">Post-processing</p>
                                    <ol className="flex flex-col gap-1.5">
                                        {job.post_log.map((s, i) => (
                                            <li key={i} className="flex gap-2 text-sm">
                                                <Icon icon={s.ok ? "mdi:check-circle-outline" : "mdi:close-circle-outline"} width="18"
                                                      className={`shrink-0 ${s.ok ? "text-success" : "text-danger"}`}/>
                                                <span className="font-medium capitalize">{s.stage}</span>
                                                <span className="text-default-500 min-w-0 break-words">{s.message}</span>
                                            </li>
                                        ))}
                                    </ol>
                                </div>
                            )}
                            <div>
                                <p className="text-sm font-semibold mb-2">Files <span className="text-default-400 font-normal">{job.files.length}</span></p>
                                <div className="rounded-xl ring-1 ring-white/[0.07] divide-y divide-white/[0.06] overflow-hidden">
                                    {job.files.map(f => {
                                        const pct = f.segments ? (f.done / f.segments) * 100 : 0;
                                        const kind = kindLabel(f);
                                        return (
                                            <div key={f.index} className={`px-3 py-2.5 flex flex-col gap-1.5 ${f.deferred ? "opacity-60" : ""}`}>
                                                <div className="flex items-center gap-2 text-sm min-w-0">
                                                    <span className="flex-1 truncate" title={f.name}>{f.name}</span>
                                                    {kind && <Chip size="sm" variant="flat">{kind}</Chip>}
                                                    {f.deferred && <Chip size="sm" variant="flat" color="default">Held back</Chip>}
                                                    <span className="text-xs text-default-500 tabular-nums w-20 text-right">{formatFileSize(f.size)}</span>
                                                </div>
                                                <div className="flex items-center gap-3">
                                                    <div className="flex-1 h-1 rounded-full bg-white/[0.07] overflow-hidden">
                                                        <div className="h-full bg-primary" style={{width: `${pct}%`}}/>
                                                    </div>
                                                    <span className="text-[11px] text-default-500 tabular-nums">
                                                        {f.done}/{f.segments} articles
                                                        {f.missing > 0 && <span className="text-warning"> · {f.missing} missing</span>}
                                                        {f.crc_errors > 0 && <span className="text-danger"> · {f.crc_errors} CRC errors</span>}
                                                    </span>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                                {job.files.some(f => f.kind.kind === "par2_volume") && (
                                    <p className="text-xs text-default-500 mt-2">
                                        Recovery files are held back and only fetched when par2 needs them.
                                    </p>
                                )}
                            </div>
                        </>
                    )}
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}
