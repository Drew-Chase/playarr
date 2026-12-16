import {Button, Checkbox, Chip, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Select, SelectItem, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMemo, useState} from "react";
import {useArrFileActions, useArrFiles, useArrLanguages, useQualityDefinitions} from "../../hooks/useArr.ts";
import {useSonarrEpisodes} from "../../hooks/useDiscover.ts";
import {ARR_NAME, type ArrService} from "../../lib/arr.ts";
import type {ArrMediaFile, RadarrMovie, SonarrSeries} from "../../lib/types.ts";
import {formatFileSize} from "../../lib/utils.ts";
import {EmptyState} from "../downloads/DownloadsModal.tsx";
import {Problem} from "../settings/SettingsKit.tsx";

const pad = (n: number) => String(n).padStart(2, "0");
const seasonName = (n: number) => (n === 0 ? "Specials" : `Season ${n}`);

/** Codec, resolution, range and sound of a file, as the arr read them. */
function mediaInfo(f: ArrMediaFile): string {
    const i = f.mediaInfo;
    if (!i) return "";
    const height = i.resolution?.split("x")[1];
    return [height && `${height}p`, i.videoCodec, i.videoDynamicRangeType, [i.audioCodec, i.audioChannels].filter(Boolean).join(" ")]
        .filter(Boolean).join(" · ");
}

function FileRow({file, episodes, selected, onToggle}: { file: ArrMediaFile; episodes?: string; selected: boolean; onToggle: () => void }) {
    const name = file.relativePath ?? file.path ?? "";
    const score = file.customFormatScore ?? 0;
    return (
        <li>
            <label className={`flex items-start gap-3 px-3 py-3 rounded-xl cursor-pointer transition-colors ${selected ? "bg-primary/10" : "hover:bg-white/[0.04]"}`}>
                <Checkbox isSelected={selected} onValueChange={onToggle} aria-label={`Select ${name}`} classNames={{base: "mt-0.5"}}/>
                <div className="min-w-0 flex-1">
                    {episodes && <p className="text-sm font-medium truncate">{episodes}</p>}
                    <p className={`break-all ${episodes ? "text-xs text-default-500" : "text-sm"}`}>{name}</p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-xs text-default-500">
                        <Chip size="sm" variant="flat" color={file.qualityCutoffNotMet ? "warning" : "default"}
                              title={file.qualityCutoffNotMet ? "Below the quality its profile wants" : undefined}>{file.quality?.quality.name ?? "Unknown quality"}</Chip>
                        <span>{file.languages?.map(l => l.name).join(", ") || "Unknown language"}</span>
                        {mediaInfo(file) && <span>{mediaInfo(file)}</span>}
                        {file.releaseGroup && <span>{file.releaseGroup}</span>}
                        {(score !== 0 || !!file.customFormats?.length) && (
                            <span title={file.customFormats?.map(c => c.name).join(", ")}>
                                Score <span className="text-foreground tabular-nums">{score > 0 ? `+${score}` : score}</span>
                                {file.customFormats?.length ? ` (${file.customFormats.map(c => c.name).join(", ")})` : ""}
                            </span>
                        )}
                    </div>
                </div>
                <span className="text-xs text-default-500 tabular-nums shrink-0 mt-1">{formatFileSize(file.size)}</span>
            </label>
        </li>
    );
}

/** Correct the quality, languages or release group of some files. */
function EditFields({svc, files, onDone}: { svc: ArrService; files: ArrMediaFile[]; onDone: () => void }) {
    const {data: qualities = []} = useQualityDefinitions(svc);
    const {data: languages = []} = useArrLanguages(svc);
    const {edit} = useArrFileActions(svc);
    const only = files.length === 1 ? files[0] : undefined;
    const [quality, setQuality] = useState(only?.quality ? String(only.quality.quality.id) : "");
    const [langs, setLangs] = useState<string[]>(only?.languages?.map(l => String(l.id)) ?? []);
    const [group, setGroup] = useState(only?.releaseGroup ?? "");
    const keep = files.length > 1 ? "Leave as it is" : undefined;
    const save = () => {
        const def = qualities.find(q => String(q.quality.id) === quality);
        const changedQuality = !!def && quality !== String(only?.quality?.quality.id ?? "");
        const changedLangs = langs.length > 0 && langs.join() !== (only?.languages?.map(l => String(l.id)).join() ?? "");
        const changedGroup = group.trim() !== (only?.releaseGroup ?? "");
        if (!changedQuality && !changedLangs && !changedGroup) return onDone();
        edit.mutate({
            ids: files.map(f => f.id),
            ...(changedQuality ? {quality: {quality: def.quality, revision: only?.quality?.revision ?? {version: 1, real: 0, isRepack: false}}} : {}),
            ...(changedLangs ? {languages: languages.filter(l => langs.includes(String(l.id))).map(l => ({id: l.id, name: l.name}))} : {}),
            ...(changedGroup ? {releaseGroup: group.trim()} : {}),
        }, {onSuccess: onDone});
    };
    return (
        <form className="w-full flex flex-col gap-3" onSubmit={e => {
            e.preventDefault();
            save();
        }}>
            <p className="text-sm text-default-500">This corrects what {ARR_NAME[svc]} knows about {only ? "the file" : `these ${files.length} files`}, not the {only ? "file" : "files"} on disk.</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <Select label="Quality" size="sm" placeholder={keep} selectedKeys={quality ? [quality] : []}
                        onSelectionChange={k => setQuality(String(Array.from(k)[0] ?? ""))}>
                    {[...qualities].sort((a, b) => b.weight - a.weight).map(q => <SelectItem key={String(q.quality.id)}>{q.quality.name}</SelectItem>)}
                </Select>
                <Select label="Languages" size="sm" placeholder={keep} selectionMode="multiple" selectedKeys={langs}
                        onSelectionChange={k => setLangs(Array.from(k).map(String))}>
                    {languages.filter(l => l.id >= 0).map(l => <SelectItem key={String(l.id)}>{l.name}</SelectItem>)}
                </Select>
                <Input label="Release group" size="sm" placeholder={keep} value={group} onValueChange={setGroup}/>
            </div>
            <div className="flex justify-end gap-2">
                <Button variant="light" onPress={onDone}>Cancel</Button>
                <Button type="submit" color="primary" isLoading={edit.isPending}>Save</Button>
            </div>
        </form>
    );
}

/** The files Sonarr or Radarr has for a title: what they are, correcting that, and deleting them. */
export default function FilesModal({svc, media, onClose, onRename}: {
    svc: ArrService; media: SonarrSeries | RadarrMovie; onClose: () => void; onRename: () => void;
}) {
    const {data: files = [], isLoading, isError, error} = useArrFiles(svc, media.id);
    const {data: episodes = []} = useSonarrEpisodes(svc === "sonarr" ? media.id : undefined);
    const {remove} = useArrFileActions(svc);
    const [picked, setPicked] = useState<Set<number>>(new Set());
    const [step, setStep] = useState<"list" | "edit" | "delete">("list");

    const seasons = useMemo(() => {
        const groups = new Map<number, ArrMediaFile[]>();
        for (const f of files) groups.set(f.seasonNumber ?? -1, [...(groups.get(f.seasonNumber ?? -1) ?? []), f]);
        for (const g of groups.values()) g.sort((a, b) => (a.relativePath ?? "").localeCompare(b.relativePath ?? "", undefined, {numeric: true}));
        return [...groups].sort((a, b) => b[0] - a[0]);
    }, [files]);
    const episodeNames = useMemo(() => {
        const names = new Map<number, string>();
        for (const f of files) {
            const eps = episodes.filter(e => e.episodeFileId === f.id).sort((a, b) => a.episodeNumber - b.episodeNumber);
            if (eps.length) names.set(f.id, `S${pad(eps[0].seasonNumber)}${eps.map(e => `E${pad(e.episodeNumber)}`).join("")} · ${eps.map(e => e.title).join(" / ")}`);
        }
        return names;
    }, [files, episodes]);

    const chosen = files.filter(f => picked.has(f.id));
    const toggle = (ids: number[], on: boolean) => setPicked(p => {
        const next = new Set(p);
        ids.forEach(id => (on ? next.add(id) : next.delete(id)));
        return next;
    });
    const done = () => {
        setStep("list");
        setPicked(new Set());
    };
    const total = chosen.reduce((n, f) => n + f.size, 0);
    const count = `${chosen.length} ${chosen.length === 1 ? "file" : "files"}`;

    return (
        <Modal isOpen onClose={onClose} size="4xl" backdrop="blur" scrollBehavior="inside">
            <ModalContent>
                <ModalHeader className="pr-12">
                    <div className="min-w-0">
                        <p>Files</p>
                        <p className="text-sm font-normal text-default-500 truncate">
                            {media.title}{files.length > 0 && ` · ${files.length} ${files.length === 1 ? "file" : "files"}, ${formatFileSize(files.reduce((n, f) => n + f.size, 0))}`}
                        </p>
                    </div>
                </ModalHeader>
                <ModalBody className="gap-4 pb-4">
                    {isLoading ? <div className="flex justify-center py-10"><Spinner/></div>
                        : isError ? <Problem text={(error as Error).message}/>
                            : files.length === 0 ? <EmptyState icon="mdi:file-hidden" title="No files yet" body={`${ARR_NAME[svc]} hasn't imported anything for ${media.title}.`}/>
                                : seasons.map(([season, list]) => {
                                    const on = list.filter(f => picked.has(f.id)).length;
                                    return (
                                        <section key={season}>
                                            {season >= 0 && (
                                                <Checkbox className="px-5" isSelected={on === list.length} isIndeterminate={on > 0 && on < list.length}
                                                          onValueChange={v => toggle(list.map(f => f.id), v)}>
                                                    <span className="text-sm font-semibold">{seasonName(season)}</span>
                                                    <span className="text-xs text-default-500 ml-2">{list.length} {list.length === 1 ? "file" : "files"}</span>
                                                </Checkbox>
                                            )}
                                            <ul>
                                                {list.map(f => <FileRow key={f.id} file={f} episodes={episodeNames.get(f.id)} selected={picked.has(f.id)}
                                                                        onToggle={() => toggle([f.id], !picked.has(f.id))}/>)}
                                            </ul>
                                        </section>
                                    );
                                })}
                </ModalBody>
                {files.length > 0 && (
                    <ModalFooter className="items-center flex-wrap border-t border-white/[0.06]">
                        {step === "edit" && chosen.length > 0 ? <EditFields svc={svc} files={chosen} onDone={done}/> : step === "delete" && chosen.length > 0 ? (
                            <>
                                <p className="text-sm mr-auto max-w-md">
                                    Delete {count} ({formatFileSize(total)}) from disk?{" "}
                                    <span className="text-default-500">{ARR_NAME[svc]} uses its recycle bin if it has one; otherwise they're gone for good. It may search for monitored ones again.</span>
                                </p>
                                <Button variant="light" onPress={() => setStep("list")}>Cancel</Button>
                                <Button color="danger" isLoading={remove.isPending} onPress={() => remove.mutate(chosen.map(f => f.id), {onSuccess: done})}>Delete {count}</Button>
                            </>
                        ) : (
                            <>
                                <p className="text-sm text-default-500 mr-auto">{chosen.length ? `${count} selected · ${formatFileSize(total)}` : "Select files to correct or delete them"}</p>
                                <Button variant="light" startContent={<Icon icon="mdi:rename-outline" width="18"/>} onPress={onRename}>Rename…</Button>
                                <Button variant="flat" isDisabled={!chosen.length} startContent={<Icon icon="mdi:pencil" width="18"/>} onPress={() => setStep("edit")}>Edit</Button>
                                <Button variant="flat" color="danger" isDisabled={!chosen.length} startContent={<Icon icon="mdi:trash-can-outline" width="18"/>} onPress={() => setStep("delete")}>Delete</Button>
                            </>
                        )}
                    </ModalFooter>
                )}
            </ModalContent>
        </Modal>
    );
}
