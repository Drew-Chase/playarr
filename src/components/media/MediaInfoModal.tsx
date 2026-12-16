import {Button, Chip, Modal, ModalBody, ModalContent, ModalHeader, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useState} from "react";
import {toast} from "sonner";
import type {PlexMedia, PlexMediaItem, PlexPart, PlexStream} from "../../lib/types.ts";
import {formatFileSize, formatTimestamp} from "../../lib/utils.ts";
import {startDownload} from "../../lib/download.ts";
import {isOptimized, versionName} from "../../lib/versions.ts";

type Field = [label: string, value: string | number | null | undefined | false];

const bitrate = (kbps?: number) => !kbps ? null : kbps >= 1000 ? `${(kbps / 1000).toFixed(1)} Mbps` : `${kbps} Kbps`;
const yes = (b?: boolean) => b ? "Yes" : null;
const upper = (s?: string) => s?.toUpperCase();

/** "HDR10", "Dolby Vision 8", "HLG" or "SDR", from the color transfer and Dolby Vision flags. */
function dynamicRange(s: PlexStream): string | null {
    if (s.DOVIPresent) return `Dolby Vision${s.DOVIProfile ? ` ${s.DOVIProfile}` : ""}${s.colorTrc === "smpte2084" ? " · HDR10" : ""}`;
    if (s.colorTrc === "smpte2084") return "HDR10";
    if (s.colorTrc === "arib-std-b67") return "HLG";
    return s.colorTrc || s.colorPrimaries ? "SDR" : null;
}

function videoFields(s: PlexStream): Field[] {
    return [
        ["Codec", [upper(s.codec), s.profile].filter(Boolean).join(" · ")],
        ["Resolution", s.width && s.height ? `${s.width}×${s.height}` : null],
        ["Frame rate", s.frameRate ? `${s.frameRate} fps` : null],
        ["Dynamic range", dynamicRange(s)],
        ["Bit depth", s.bitDepth ? `${s.bitDepth}-bit` : null],
        ["Chroma", s.chromaSubsampling],
        ["Scan", s.scanType],
        ["Color", [s.colorPrimaries, s.colorTrc, s.colorSpace, s.colorRange].filter(Boolean).join(" · ")],
        ["Bitrate", bitrate(s.bitrate)],
        ["Language", s.language],
    ];
}

function audioFields(s: PlexStream): Field[] {
    return [
        ["Codec", [upper(s.codec), s.profile].filter(Boolean).join(" · ")],
        ["Channels", s.channels ? `${s.channels}${s.audioChannelLayout ? ` (${s.audioChannelLayout})` : ""}` : null],
        ["Sample rate", s.samplingRate ? `${(s.samplingRate / 1000).toFixed(1)} kHz` : null],
        ["Bitrate", bitrate(s.bitrate)],
        ["Language", s.language],
        ["Title", s.title],
        ["Default", yes(s.default)],
    ];
}

function subtitleFields(s: PlexStream): Field[] {
    return [
        ["Format", upper(s.codec)],
        ["Language", s.language],
        ["Title", s.title],
        ["Source", s.key ? "Separate file" : "In the video file"],
        ["Forced", yes(s.forced)],
        ["Default", yes(s.default)],
    ];
}

function Fields({fields}: { fields: Field[] }) {
    const shown = fields.filter(([, v]) => v !== null && v !== undefined && v !== false && v !== "");
    return (
        <dl className="grid grid-cols-[minmax(7rem,auto)_1fr] gap-x-4 gap-y-1 text-sm">
            {shown.map(([label, value]) => (
                <div key={label} className="contents">
                    <dt className="text-default-500">{label}</dt>
                    <dd className="text-foreground break-words">{value}</dd>
                </div>
            ))}
        </dl>
    );
}

const KINDS: { type: number; title: string; icon: string; fields: (s: PlexStream) => Field[] }[] = [
    {type: 1, title: "Video", icon: "mdi:video-outline", fields: videoFields},
    {type: 2, title: "Audio", icon: "mdi:volume-high", fields: audioFields},
    {type: 3, title: "Subtitles", icon: "mdi:subtitles-outline", fields: subtitleFields},
];

function StreamCard({stream, fields}: { stream: PlexStream; fields: Field[] }) {
    return (
        <li className="rounded-medium bg-content2 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2 mb-2">
                <span className="text-sm font-medium">{stream.extendedDisplayTitle || stream.displayTitle || `Track ${stream.index ?? stream.id}`}</span>
                {stream.selected && <Chip size="sm" variant="flat" color="primary" className="h-5 text-xs">Selected</Chip>}
            </div>
            <Fields fields={fields}/>
        </li>
    );
}

function PartInfo({ratingKey, part, showHeading, index}: { ratingKey: string; part: PlexPart; showHeading: boolean; index: number }) {
    const streams = part.Stream ?? [];
    return (
        <section className="flex flex-col gap-4">
            {showHeading && <h3 className="text-sm font-semibold text-default-600">Part {index + 1}</h3>}
            {part.file && (
                <div className="flex items-start gap-2 rounded-medium bg-content2 px-4 py-3">
                    <Icon icon="mdi:file-video-outline" width="18" className="text-default-500 mt-0.5 shrink-0"/>
                    <div className="min-w-0 flex-1">
                        <p className="text-xs font-mono break-all">{part.file}</p>
                        <p className="text-xs text-default-500 mt-1">
                            {[upper(part.container), part.size ? formatFileSize(part.size) : null, part.duration ? formatTimestamp(part.duration) : null]
                                .filter(Boolean).join(" · ")}
                        </p>
                    </div>
                    <Button isIconOnly size="sm" variant="light" aria-label="Download this file" onPress={() => void startDownload(ratingKey, part.id)}>
                        <Icon icon="mdi:download" width="16"/>
                    </Button>
                    <Button isIconOnly size="sm" variant="light" aria-label="Copy the file's path"
                            onPress={() => navigator.clipboard.writeText(part.file).then(() => toast.success("Path copied"), () => toast.error("Couldn't copy"))}>
                        <Icon icon="mdi:content-copy" width="16"/>
                    </Button>
                </div>
            )}
            {KINDS.map(kind => {
                const list = streams.filter(s => s.streamType === kind.type);
                if (list.length === 0) return null;
                return (
                    <div key={kind.type} className="flex flex-col gap-2">
                        <h4 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-default-500">
                            <Icon icon={kind.icon} width="16"/>{kind.title}
                            <span className="font-normal normal-case tracking-normal">{list.length > 1 ? `· ${list.length}` : ""}</span>
                        </h4>
                        <ul className="flex flex-col gap-2">
                            {list.map(s => <StreamCard key={s.id} stream={s} fields={kind.fields(s)}/>)}
                        </ul>
                    </div>
                );
            })}
            {streams.length === 0 && (
                <p className="text-sm text-default-500">Plex hasn't read this file's streams yet. Analyze Media fills them in.</p>
            )}
        </section>
    );
}

function VersionInfo({ratingKey, media}: { ratingKey: string; media: PlexMedia }) {
    const size = media.Part?.reduce((sum, p) => sum + (p.size || 0), 0) ?? 0;
    return (
        <div className="flex flex-col gap-5">
            <div className="rounded-medium bg-content2 px-4 py-3">
                <Fields fields={[
                    ["Container", upper(media.container)],
                    ["Duration", media.duration ? formatTimestamp(media.duration) : null],
                    ["Size", size ? formatFileSize(size) : null],
                    ["Bitrate", bitrate(media.bitrate)],
                    ["Aspect ratio", media.aspectRatio ? `${media.aspectRatio}:1` : null],
                    ["Optimized by Plex", yes(isOptimized(media))],
                ]}/>
            </div>
            {media.Part?.map((part, i) => <PartInfo key={part.id} ratingKey={ratingKey} part={part} index={i} showHeading={media.Part.length > 1}/>)}
        </div>
    );
}

/** Plex's "Get Info": every version's files and the streams inside them. */
export default function MediaInfoModal({item, onClose}: { item: PlexMediaItem; onClose: () => void }) {
    const versions = item.Media ?? [];
    const [selected, setSelected] = useState(String(versions[0]?.id ?? ""));
    const heading = [item.grandparentTitle, item.type === "episode" && item.parentIndex !== undefined && item.index !== undefined
        ? `S${item.parentIndex}·E${item.index}` : null, item.title].filter(Boolean).join(" · ");
    return (
        <Modal isOpen onClose={onClose} size="2xl" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5">
                    Media info
                    <span className="text-sm font-normal text-default-500">{heading}</span>
                </ModalHeader>
                <ModalBody className="pb-6">
                    {versions.length === 0 && <p className="text-sm text-default-500">This has no files in Plex.</p>}
                    {versions.length === 1 && <VersionInfo ratingKey={item.ratingKey} media={versions[0]}/>}
                    {versions.length > 1 && (
                        <Tabs aria-label="Versions" selectedKey={selected} onSelectionChange={k => setSelected(String(k))} variant="underlined"
                              classNames={{tabList: "flex-wrap"}}>
                            {versions.map(m => (
                                <Tab key={String(m.id)} title={versionName(m)}>
                                    <VersionInfo ratingKey={item.ratingKey} media={m}/>
                                </Tab>
                            ))}
                        </Tabs>
                    )}
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}
