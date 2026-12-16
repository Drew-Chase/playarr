import {Button, Chip, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Progress, Switch, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQueries, useQuery, useQueryClient} from "@tanstack/react-query";
import {useState} from "react";
import {Link} from "react-router-dom";
import {toast} from "sonner";
import {optimizeApi, type OptimizedVersion, type QueuedConversion} from "../../lib/optimize.ts";
import {formatFileSize, plexThumb} from "../../lib/utils.ts";
import {Loading, Problem, SettingsCard} from "../settings/SettingsKit.tsx";

const KEY = ["optimize", "overview"];
/** Sizes are read for this many versions; each takes a request to Plex. */
const SIZED = 60;

function useChange<T>(mutationFn: (v: T) => Promise<unknown>) {
    const qc = useQueryClient();
    return useMutation({mutationFn, onSettled: () => qc.invalidateQueries({queryKey: ["optimize"]}), onError: e => void toast.error(e.message)});
}

function QueueRow({entry, isNext}: { entry: QueuedConversion; isNext: boolean }) {
    const first = useChange(optimizeApi.first);
    const cancel = useChange(optimizeApi.cancel);
    const running = entry.progress !== null;
    return (
        <li className="flex items-center gap-3 py-3">
            <span className="w-9 h-[54px] shrink-0 rounded-small overflow-hidden bg-content3">
                {entry.thumb && <img src={plexThumb(entry.rating_key, entry.thumb)} alt="" loading="lazy" className="w-full h-full object-cover"/>}
            </span>
            <div className="min-w-0 flex-1">
                <Link to={`/detail/${entry.rating_key}`} className="block text-sm font-medium truncate hover:underline">{entry.title}</Link>
                <p className="text-xs text-default-500 truncate">{[entry.subtitle, entry.target].filter(Boolean).join(" · ")}</p>
                {running && (
                    <div className="flex items-center gap-3 mt-1.5">
                        <Progress size="sm" color="primary" aria-label={`Converting ${entry.title}`} value={entry.progress!}/>
                        <span className="text-xs text-default-500 tabular-nums">{Math.round(entry.progress!)}%</span>
                    </div>
                )}
            </div>
            {!running && !isNext && (
                <Tooltip content="Make this one next" closeDelay={0}>
                    <Button isIconOnly size="sm" variant="light" aria-label={`Make ${entry.title} next`} isLoading={first.isPending} onPress={() => first.mutate(entry)}>
                        <Icon icon="mdi:arrow-collapse-up" width="18"/>
                    </Button>
                </Tooltip>
            )}
            <Tooltip content="Don't make this one" closeDelay={0}>
                <Button isIconOnly size="sm" variant="light" aria-label={`Cancel ${entry.title}`} isLoading={cancel.isPending} onPress={() => cancel.mutate(entry)}>
                    <Icon icon="mdi:close" width="18"/>
                </Button>
            </Tooltip>
        </li>
    );
}

function VersionRow({version, size, onRemove}: { version: OptimizedVersion; size?: number; onRemove: () => void }) {
    const failed = version.state === "failed" || !!version.error;
    const complete = !failed && version.total > 0 && version.done >= version.total;
    return (
        <li className="flex items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate">{version.title}</p>
                <p className="text-xs text-default-500">
                    {[version.target, version.total > 1 && `${version.done} of ${version.total} videos`, size ? formatFileSize(size) : ""].filter(Boolean).join(" · ")}
                </p>
                {version.error && <p className="text-xs text-danger mt-0.5">{version.error}</p>}
            </div>
            <Chip size="sm" variant="flat" color={failed ? "danger" : complete ? "success" : "default"}>{failed ? "Failed" : complete ? "Ready" : "Waiting"}</Chip>
            <Button isIconOnly size="sm" variant="light" color="danger" aria-label={`Delete ${version.title}, ${version.target}`} onPress={onRemove}>
                <Icon icon="mdi:trash-can-outline" width="18"/>
            </Button>
        </li>
    );
}

function RemoveModal({version, size, onClose}: { version: OptimizedVersion; size?: number; onClose: () => void }) {
    const remove = useChange(optimizeApi.remove);
    return (
        <Modal isOpen onClose={onClose} backdrop="blur">
            <ModalContent>
                <ModalHeader>Delete this optimized version?</ModalHeader>
                <ModalBody className="text-sm text-default-600">
                    <p><strong>{version.title}</strong> · {version.target}</p>
                    <p>Plex deletes the {version.total > 1 ? "files" : "file"} it made{size ? `, ${formatFileSize(size)}` : ""}. The {version.total > 1 ? "originals stay" : "original stays"}.</p>
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="danger" isLoading={remove.isPending} onPress={() => remove.mutate(version.id, {onSuccess: onClose})}>Delete</Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

/** What Plex converts ahead of time: the queue, and the versions it made with the space they take. */
export default function OptimizedVersions() {
    const {data, isLoading, error} = useQuery({
        queryKey: KEY, queryFn: optimizeApi.get, retry: false,
        refetchInterval: q => q.state.data?.queue.length ? 4000 : 30_000,
    });
    const pause = useChange(optimizeApi.pause);
    const [removing, setRemoving] = useState<OptimizedVersion | null>(null);
    const items = data?.items ?? [];
    const sizes = useQueries({
        queries: items.slice(0, SIZED).map(i => ({
            queryKey: ["optimize", "files", i.id, i.done], queryFn: () => optimizeApi.files(i.id), staleTime: 5 * 60_000, retry: false, enabled: i.done > 0,
        })),
    });
    if (isLoading) return <Loading/>;
    if (!data) return <Problem text={error?.message ?? "Plex didn't answer."}/>;
    const total = sizes.reduce((n, s) => n + (s.data?.size ?? 0), 0);
    const sizeOf = (v: OptimizedVersion) => sizes[items.indexOf(v)]?.data?.size;
    return (
        <div className="flex flex-col gap-6 max-w-5xl">
            <SettingsCard id="queue" title="Queue" description={data.queue.length ? `${data.queue.length.toLocaleString()} to make` : "Nothing to make"}
                          actions={<Switch size="sm" isSelected={!data.paused} isDisabled={pause.isPending} onValueChange={on => pause.mutate(!on)}>
                              <span className="text-sm">{data.paused ? "Paused" : "Running"}</span>
                          </Switch>}>
                {data.queue.length ? (
                    <ul className="divide-y divide-white/5 -my-2">
                        {data.queue.slice(0, 100).map((q, i) => <QueueRow key={q.id} entry={q} isNext={i === 0 || (i === 1 && data.queue[0].progress !== null)}/>)}
                        {data.queue.length > 100 && <li className="py-3 text-sm text-default-500">and {(data.queue.length - 100).toLocaleString()} more</li>}
                    </ul>
                ) : (
                    <p className="text-sm text-default-500">
                        Choose Optimize in the ⋮ menu of a movie, show, season or episode, or in a library's Manage menu.
                    </p>
                )}
            </SettingsCard>
            {items.length > 0 && (
                <SettingsCard id="versions" title="Optimized versions"
                              description={[`${items.length.toLocaleString()} ${items.length === 1 ? "version" : "versions"}`, total > 0 && `${formatFileSize(total)} on disk${items.length > SIZED ? ` for the first ${SIZED}` : ""}`].filter(Boolean).join(" · ")}>
                    <ul className="divide-y divide-white/5 -my-2">
                        {items.map(v => <VersionRow key={v.id} version={v} size={sizeOf(v)} onRemove={() => setRemoving(v)}/>)}
                    </ul>
                </SettingsCard>
            )}
            {removing && <RemoveModal version={removing} size={sizeOf(removing)} onClose={() => setRemoving(null)}/>}
        </div>
    );
}
