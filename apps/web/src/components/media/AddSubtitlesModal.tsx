import {useRef, useState} from "react";
import {Button, Chip, Modal, ModalBody, ModalContent, ModalHeader, Select, SelectItem, Spinner, Switch, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {LANGUAGES, knownLanguage} from "../../lib/languages.ts";
import {plexApi} from "../../lib/plex.ts";
import type {AddedSubtitle} from "../../lib/plex.ts";
import {usePreferences} from "../../lib/preferences.ts";
import type {PlexMediaItem} from "../../lib/types.ts";
import {formatFileSize} from "../../lib/utils.ts";

const ACCEPT = ".srt,.ass,.ssa,.vtt,.smi";

/** Find subtitles for a movie or episode online, or upload a file. */
export default function AddSubtitlesModal({item, onClose, onAdded}: {
    item: PlexMediaItem;
    onClose: () => void;
    /** The new track, once Plex has it. */
    onAdded?: (added: AddedSubtitle) => void;
}) {
    const qc = useQueryClient();
    const {languages} = usePreferences();
    const [picked, setPicked] = useState("");
    const language = picked || knownLanguage(languages.subtitles, languages.audio);
    const [sdh, setSdh] = useState(false);
    const [forced, setForced] = useState(false);
    const [tab, setTab] = useState("search");
    const [file, setFile] = useState<File | null>(null);
    const [dragging, setDragging] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    const search = useQuery({
        queryKey: ["plex", "subtitle-search", item.ratingKey, language, sdh, forced],
        queryFn: () => plexApi.searchSubtitles(item.ratingKey, {language, sdh, forced}),
        enabled: tab === "search",
        staleTime: 5 * 60_000,
        retry: false,
    });
    const add = useMutation({
        mutationFn: (source: string | File) => typeof source === "string"
            ? plexApi.downloadSubtitles(item.ratingKey, source)
            : plexApi.uploadSubtitles(item.ratingKey, source, {language, sdh, forced}),
        onSuccess: added => {
            void qc.invalidateQueries({queryKey: ["plex", "metadata", item.ratingKey]});
            if (added.streamId) {
                toast.success("Subtitles added");
                onAdded?.(added);
            } else {
                toast.info("Plex is still adding the subtitles", {description: "They will be in the list in a moment."});
            }
            onClose();
        },
        onError: err => toast.error("Could not add the subtitles", {description: err instanceof Error ? err.message : String(err)}),
    });

    const choose = (files: FileList | null) => {
        const chosen = files?.[0];
        if (!chosen) return;
        if (!ACCEPT.split(",").some(ext => chosen.name.toLowerCase().endsWith(ext))) {
            toast.error("That isn't a subtitle file", {description: "Choose an SRT, ASS, SSA, VTT or SMI file."});
            return;
        }
        setFile(chosen);
    };
    const name = item.type === "episode" ? `${item.grandparentTitle} · S${item.parentIndex}E${item.index}` : item.title;

    return (
        <Modal isOpen onClose={onClose} size="2xl" scrollBehavior="inside" backdrop="blur" classNames={{wrapper: "z-[100001]", backdrop: "z-[100000]"}}>
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5">
                    Add subtitles
                    <span className="text-sm font-normal text-default-500">{name} · everyone who watches this will have them</span>
                </ModalHeader>
                {/* Keys typed here must not control the video behind it */}
                <ModalBody className="pb-6 gap-4" onKeyDown={e => e.key !== "Escape" && e.stopPropagation()}>
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
                        <Select aria-label="Language" size="sm" className="w-48" disallowEmptySelection selectedKeys={[language]}
                                classNames={{popoverContent: "z-[100002]"}} popoverProps={{classNames: {base: "z-[100002]"}}}
                                onSelectionChange={keys => setPicked(String(Array.from(keys)[0]))}>
                            {LANGUAGES.map(l => <SelectItem key={l.value}>{l.label}</SelectItem>)}
                        </Select>
                        <Switch size="sm" isSelected={sdh} onValueChange={setSdh}>SDH</Switch>
                        <Switch size="sm" isSelected={forced} onValueChange={setForced}>Only other languages spoken</Switch>
                    </div>
                    <Tabs aria-label="Where from" selectedKey={tab} onSelectionChange={k => setTab(String(k))} size="sm" fullWidth>
                        <Tab key="search" title="Find online">
                            {search.isLoading ? <div className="flex justify-center py-12"><Spinner label="Searching…"/></div>
                                : search.isError ? <p className="py-8 text-center text-sm text-warning">The search failed: {search.error.message}</p>
                                    : !search.data?.length ? <p className="py-8 text-center text-sm text-default-500">Nothing found. Try another language, or upload a file.</p> : (
                                        <ul className="flex flex-col divide-y divide-white/[0.06]">
                                            {search.data.map(s => (
                                                <li key={s.key} className="flex items-center gap-3 py-2.5">
                                                    <div className="flex-1 min-w-0">
                                                        <p className="text-sm break-words">{s.title}</p>
                                                        <p className="text-xs text-default-500">
                                                            {[s.provider, s.format?.toUpperCase(), s.downloads ? `${s.downloads.toLocaleString()} downloads` : ""].filter(Boolean).join(" · ")}
                                                        </p>
                                                    </div>
                                                    {s.perfectMatch && <Chip size="sm" color="primary" variant="flat">Made for this file</Chip>}
                                                    {s.sdh && <Chip size="sm" variant="flat">SDH</Chip>}
                                                    {s.forced && <Chip size="sm" variant="flat">Forced</Chip>}
                                                    <Button size="sm" variant="flat" color="primary" aria-label={`Add ${s.title}`}
                                                            isLoading={add.isPending && add.variables === s.key} isDisabled={add.isPending}
                                                            onPress={() => add.mutate(s.key)}>Add</Button>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                        </Tab>
                        <Tab key="upload" title="Upload a file">
                            <input ref={inputRef} type="file" accept={ACCEPT} className="hidden" onChange={e => {
                                choose(e.target.files);
                                e.target.value = "";
                            }}/>
                            <button type="button" onClick={() => inputRef.current?.click()}
                                    onDragOver={e => {
                                        e.preventDefault();
                                        setDragging(true);
                                    }}
                                    onDragLeave={() => setDragging(false)}
                                    onDrop={e => {
                                        e.preventDefault();
                                        setDragging(false);
                                        choose(e.dataTransfer.files);
                                    }}
                                    className={`w-full rounded-large border-2 border-dashed px-6 py-10 flex flex-col items-center gap-2 transition-colors ${
                                        dragging ? "border-primary bg-primary/10" : "border-default-300 hover:border-default-400"}`}>
                                <Icon icon={file ? "mdi:file-check-outline" : "mdi:tray-arrow-up"} width="28" className={file ? "text-primary" : "text-default-500"}/>
                                <span className="text-sm font-medium break-all">{file ? file.name : "Drop a subtitle file here, or choose one"}</span>
                                <span className="text-xs text-default-500">{file ? `${formatFileSize(file.size)} · choose another` : "SRT, ASS, SSA, VTT or SMI, up to 2 MB"}</span>
                            </button>
                            <div className="flex justify-end mt-4">
                                <Button color="primary" isDisabled={!file} isLoading={add.isPending} onPress={() => file && add.mutate(file)}>
                                    Add {LANGUAGES.find(l => l.value === language)?.label} subtitles
                                </Button>
                            </div>
                        </Tab>
                    </Tabs>
                </ModalBody>
            </ModalContent>
        </Modal>
    );
}
