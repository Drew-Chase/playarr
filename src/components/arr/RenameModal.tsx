import {Button, Checkbox, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Spinner} from "@heroui/react";
import {useState} from "react";
import {useArrFileActions, useRenamePreview} from "../../hooks/useArr.ts";
import {ARR_NAME, type ArrService} from "../../lib/arr.ts";
import type {RadarrMovie, SonarrSeries} from "../../lib/types.ts";
import {EmptyState} from "../downloads/DownloadsModal.tsx";
import {Problem} from "../settings/SettingsKit.tsx";

/** Old and new names share most of their text; only what differs stands out. */
function split(a: string, b: string): [string, string, string] {
    let start = 0;
    while (start < a.length && start < b.length && a[start] === b[start]) start++;
    let end = 0;
    while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
    return [a.slice(0, start), a.slice(start, a.length - end), a.slice(a.length - end)];
}

function Name({text, other, tone}: { text: string; other: string; tone: "old" | "new" }) {
    const [before, changed, after] = split(text, other);
    return (
        <span className="break-all">
            {before}<span className={tone === "new" ? "bg-success/20 text-success rounded-sm" : "bg-danger/20 text-danger rounded-sm"}>{changed}</span>{after}
        </span>
    );
}

/** What renaming to the naming settings would change, and doing it. */
export default function RenameModal({svc, media, onClose}: { svc: ArrService; media: SonarrSeries | RadarrMovie; onClose: () => void }) {
    const {data = [], isLoading, isError, error} = useRenamePreview(svc, media.id);
    const {rename} = useArrFileActions(svc);
    const [skipped, setSkipped] = useState<Set<number>>(new Set());
    const items = data.map(r => ({...r, id: (r.episodeFileId ?? r.movieFileId)!}));
    const ids = items.map(i => i.id).filter(id => !skipped.has(id));
    return (
        <Modal isOpen onClose={onClose} size="4xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="pr-12">
                    <div className="min-w-0">
                        <p>Rename files</p>
                        <p className="text-sm font-normal text-default-500 truncate">{media.title} · named by {ARR_NAME[svc]}'s naming settings</p>
                    </div>
                </ModalHeader>
                <ModalBody className="pb-4">
                    {isLoading ? <div className="flex justify-center py-10"><Spinner/></div>
                        : isError ? <Problem text={(error as Error).message}/>
                            : items.length === 0 ? (
                                <EmptyState icon="mdi:check-circle-outline" title="Nothing to rename"
                                            body={`Every file already has the name ${ARR_NAME[svc]} would give it, or renaming is switched off in its naming settings.`}/>
                            ) : (
                                <>
                                    <p className="text-xs text-default-500 font-mono break-all px-3">{media.path}</p>
                                    <ul>
                                        {items.map(i => (
                                            <li key={i.id}>
                                                <label className="flex items-start gap-3 px-3 py-2.5 rounded-xl cursor-pointer hover:bg-white/[0.04]">
                                                    <Checkbox isSelected={!skipped.has(i.id)} aria-label={`Rename ${i.existingPath}`} onValueChange={on => setSkipped(s => {
                                                        const next = new Set(s);
                                                        if (on) next.delete(i.id);
                                                        else next.add(i.id);
                                                        return next;
                                                    })}/>
                                                    <div className="min-w-0 text-sm flex flex-col gap-0.5">
                                                        <span className="text-default-500"><Name text={i.existingPath} other={i.newPath} tone="old"/></span>
                                                        <Name text={i.newPath} other={i.existingPath} tone="new"/>
                                                    </div>
                                                </label>
                                            </li>
                                        ))}
                                    </ul>
                                </>
                            )}
                </ModalBody>
                {items.length > 0 && (
                    <ModalFooter className="items-center border-t border-white/[0.06]">
                        <Checkbox className="mr-auto" isSelected={ids.length === items.length} isIndeterminate={ids.length > 0 && ids.length < items.length}
                                  onValueChange={on => setSkipped(on ? new Set() : new Set(items.map(i => i.id)))}>
                            <span className="text-sm">All {items.length}</span>
                        </Checkbox>
                        <Button variant="light" onPress={onClose}>Cancel</Button>
                        <Button color="primary" isDisabled={!ids.length} isLoading={rename.isPending}
                                onPress={() => rename.mutate({mediaId: media.id, files: ids}, {onSuccess: onClose})}>
                            Rename {ids.length} {ids.length === 1 ? "file" : "files"}
                        </Button>
                    </ModalFooter>
                )}
            </ModalContent>
        </Modal>
    );
}
