import {Button, Modal, ModalBody, ModalContent, ModalHeader} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useState} from "react";
import {startDownload} from "../../lib/download.ts";
import type {PlexMediaItem} from "../../lib/types.ts";
import {formatFileSize} from "../../lib/utils.ts";
import {versionName} from "../../lib/versions.ts";

const fileName = (file?: string) => file?.split(/[\\/]/).pop() || undefined;

/** Every file of an item, one per version and part, to download. */
export function downloadableFiles(item: PlexMediaItem) {
    return (item.Media ?? []).flatMap(m => (m.Part ?? []).map((p, i) => ({
        partId: p.id,
        label: fileName(p.file) ?? `${versionName(m)}${m.Part.length > 1 ? ` · part ${i + 1}` : ""}`,
        detail: [versionName(m), p.size ? formatFileSize(p.size) : null].filter(Boolean).join(" · "),
    })));
}

/** Picks which file to download when a title has more than one. */
export default function DownloadModal({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const files = downloadableFiles(item);
    const [busy, setBusy] = useState<number | null>(null);
    const download = async (partId: number) => {
        setBusy(partId);
        await startDownload(item.ratingKey, partId);
        setBusy(null);
    };
    return (
        <Modal isOpen onClose={onClose} size="lg" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5">
                    Download
                    <span className="text-sm font-normal text-default-500">{item.title}</span>
                </ModalHeader>
                <ModalBody className="pb-6">
                    {files.length === 0 ? (
                        <p className="text-sm text-default-500">This has no files in Plex.</p>
                    ) : (
                        <ul className="flex flex-col gap-2">
                            {files.map(f => (
                                <li key={f.partId} className="flex items-center gap-3 rounded-medium bg-content2 px-4 py-3">
                                    <Icon icon="mdi:file-video-outline" width="20" className="text-default-500 shrink-0"/>
                                    <div className="min-w-0 flex-1">
                                        <p className="text-sm font-medium break-all">{f.label}</p>
                                        {f.detail && <p className="text-xs text-default-500">{f.detail}</p>}
                                    </div>
                                    <Button size="sm" color="primary" variant="flat" isLoading={busy === f.partId}
                                            startContent={busy === f.partId ? null : <Icon icon="mdi:download" width="16"/>}
                                            onPress={() => void download(f.partId)}>
                                        Download
                                    </Button>
                                </li>
                            ))}
                        </ul>
                    )}
                    <p className="text-xs text-default-400">The original file, as it is on the server. Plex decides who may download.</p>
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}
