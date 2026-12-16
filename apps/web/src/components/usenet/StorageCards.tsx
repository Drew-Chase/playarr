import {Button, Checkbox, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useState} from "react";
import {useUsenetAction, useUsenetArrFolders, useUsenetFolders} from "../../hooks/useUsenet.ts";
import {type ArrFolder, type UsenetFolder, usenetApi} from "../../lib/usenet.ts";
import {formatFileSize} from "../../lib/utils.ts";
import {Loading, Problem, SettingsSubheading} from "../settings/SettingsKit.tsx";

function FolderRow({folder, reserve}: { folder: UsenetFolder; reserve: number }) {
    const used = folder.total && folder.free != null ? 1 - folder.free / folder.total : null;
    const low = folder.free != null && folder.free < reserve;
    const problem = !folder.exists ? "Made when it is first needed" : !folder.writable ? "Playarr can't write here" : null;
    return (
        <div className="grid grid-cols-1 sm:grid-cols-[8rem_minmax(0,1fr)_12rem] gap-x-4 gap-y-1.5 py-3 sm:items-center">
            <p className="text-sm font-medium truncate">{folder.label}</p>
            <div className="min-w-0">
                <p className="text-xs font-mono text-default-500 truncate" title={folder.path}>{folder.path}</p>
                {problem && <p className={`text-xs mt-0.5 ${folder.exists ? "text-danger" : "text-default-400"}`}>{problem}</p>}
            </div>
            {used != null && folder.free != null && folder.total != null && (
                <div>
                    <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden" role="img" aria-label={`${Math.round(used * 100)}% used`}>
                        <div className={`h-full rounded-full ${low ? "bg-danger" : "bg-primary"}`} style={{width: `${used * 100}%`}}/>
                    </div>
                    <p className={`text-xs mt-1 tabular-nums ${low ? "text-danger" : "text-default-500"}`}>
                        {formatFileSize(folder.free)} free of {formatFileSize(folder.total)}
                    </p>
                </div>
            )}
        </div>
    );
}

function Leftovers({items}: { items: { name: string; size: number; files: number }[] }) {
    const [picked, setPicked] = useState<Set<string>>(new Set());
    const [asking, setAsking] = useState(false);
    const remove = useUsenetAction((names: string[]) => usenetApi.deleteLeftovers(names), names => `Deleted ${names.length} ${names.length === 1 ? "folder" : "folders"}`);
    const chosen = items.filter(i => picked.has(i.name));
    const size = chosen.reduce((n, i) => n + i.size, 0);
    return (
        <div>
            <div className="flex flex-wrap items-center gap-2 mb-1">
                <Checkbox size="sm" isSelected={chosen.length === items.length} isIndeterminate={chosen.length > 0 && chosen.length < items.length}
                          onValueChange={all => setPicked(new Set(all ? items.map(i => i.name) : []))}>Select all</Checkbox>
                <Button size="sm" variant="flat" color="danger" className="ml-auto" isDisabled={!chosen.length} onPress={() => setAsking(true)}>
                    Delete{chosen.length ? ` (${formatFileSize(size)})` : ""}
                </Button>
            </div>
            <ul className="divide-y divide-white/[0.06] max-h-72 overflow-y-auto">
                {items.map(i => (
                    <li key={i.name} className="flex items-center gap-3 py-2">
                        <Checkbox size="sm" className="min-w-0 flex-1" classNames={{label: "truncate text-sm"}} isSelected={picked.has(i.name)}
                                  onValueChange={on => setPicked(p => {
                                      const next = new Set(p);
                                      if (on) next.add(i.name); else next.delete(i.name);
                                      return next;
                                  })}>{i.name}</Checkbox>
                        <span className="text-xs text-default-500 tabular-nums shrink-0">{i.files} {i.files === 1 ? "file" : "files"} · {formatFileSize(i.size)}</span>
                    </li>
                ))}
            </ul>
            <Modal isOpen={asking} onClose={() => setAsking(false)} size="md">
                <ModalContent>
                    <ModalHeader>Delete {chosen.length} {chosen.length === 1 ? "folder" : "folders"}?</ModalHeader>
                    <ModalBody><p className="text-sm text-default-500">
                        This frees {formatFileSize(size)} and can't be undone. Failed downloads among them can still be retried from their NZB, starting over.
                    </p></ModalBody>
                    <ModalFooter>
                        <Button variant="light" onPress={() => setAsking(false)}>Cancel</Button>
                        <Button color="danger" isLoading={remove.isPending}
                                onPress={() => remove.mutate(chosen.map(i => i.name), {onSuccess: () => setAsking(false)})}>Delete</Button>
                    </ModalFooter>
                </ModalContent>
            </Modal>
        </div>
    );
}

/** The saved folders: free space, problems, and what old jobs left behind. */
export function FolderStatus({minFreeGb}: { minFreeGb: number }) {
    const {data, isLoading, isError, error} = useUsenetFolders();
    if (isLoading) return <Loading/>;
    if (isError || !data) return <Problem text={(error as Error | null)?.message ?? "Couldn't read the folders"}/>;
    return (
        <div>
            <SettingsSubheading>Disk space</SettingsSubheading>
            <div className="divide-y divide-white/[0.06]">
                {data.folders.map(f => <FolderRow key={`${f.label}:${f.path}`} folder={f} reserve={minFreeGb * 1024 ** 3}/>)}
            </div>
            {data.leftovers.length > 0 && (
                <>
                    <SettingsSubheading>Left over</SettingsSubheading>
                    <p className="text-xs text-default-500 mb-3">Folders in the downloading folder that nothing in the queue uses, such as the files of failed downloads.</p>
                    <Leftovers items={data.leftovers}/>
                </>
            )}
        </div>
    );
}

function ArrRow({row, path}: { row: ArrFolder; path: string }) {
    const [local, setLocal] = useState("");
    const map = useUsenetAction((p: string) => usenetApi.mapArrFolder(row.service.toLowerCase(), p), () => `Told ${row.service} where the folder is`);
    const good = row.connected && row.sees;
    const text = row.error ?? (!row.connected ? "No download client for Playarr's downloader yet. Add one with the details above."
        : row.sees ? (row.mapped_to ? `Finds finished downloads at ${row.mapped_to}` : "Finds finished downloads at the same path")
            : row.mapped_to ? `Doesn't find ${row.mapped_to}, where its path mapping points`
                : `Doesn't find ${path}. If it runs in another container, enter the same folder as ${row.service} sees it.`);
    return (
        <div className="flex flex-col gap-2 py-3">
            <div className="flex items-start gap-2.5">
                <Icon icon={good ? "mdi:check-circle" : "mdi:alert-circle-outline"} width="18" className={`mt-0.5 shrink-0 ${good ? "text-primary" : "text-warning"}`}/>
                <div className="min-w-0">
                    <p className="text-sm font-medium">{row.service}</p>
                    <p className="text-xs text-default-500 break-words">{text}</p>
                </div>
            </div>
            {row.connected && !row.sees && !row.mapped_to && (
                <form className="flex gap-2 max-w-xl sm:pl-7" onSubmit={e => {
                    e.preventDefault();
                    map.mutate(local);
                }}>
                    <Input size="sm" aria-label={`The finished folder in ${row.service}`} placeholder="/data/usenet/complete" value={local} onValueChange={setLocal}/>
                    <Button size="sm" type="submit" color="primary" className="shrink-0" isDisabled={!local.trim()} isLoading={map.isPending}>Add mapping</Button>
                </form>
            )}
        </div>
    );
}

/** Whether Sonarr and Radarr can read the finished folder. */
export function ArrFolderStatus() {
    const {data, isLoading, isError, error} = useUsenetArrFolders();
    if (isLoading) return <Loading/>;
    if (isError || !data) return <Problem text={(error as Error | null)?.message ?? "Couldn't ask Sonarr and Radarr"}/>;
    if (!data.services.length) return null;
    return (
        <div>
            <SettingsSubheading>Finished folder</SettingsSubheading>
            <div className="divide-y divide-white/[0.06]">
                {data.services.map(s => <ArrRow key={s.service} row={s} path={data.path}/>)}
            </div>
        </div>
    );
}
