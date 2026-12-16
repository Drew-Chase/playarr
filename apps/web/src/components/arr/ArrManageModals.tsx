import {type ReactNode, useMemo, useState} from "react";
import {Button, Checkbox, Chip, Input, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Select, SelectItem, Switch} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useArrMediaEdits, useArrTags} from "../../hooks/useArr.ts";
import {useRadarrProfiles, useRadarrRootFolders, useSonarrProfiles, useSonarrRootFolders} from "../../hooks/useDiscover.ts";
import {ARR_NAME, type ArrService, arrPoster} from "../../lib/arr.ts";
import {formatFileSize} from "../../lib/utils.ts";
import type {RadarrMovie, RootFolder, SonarrSeries} from "../../lib/types.ts";

type Media = SonarrSeries | RadarrMovie;

function sizeOnDisk(svc: ArrService, media: Media): number {
    return svc === "sonarr" ? (media as SonarrSeries).statistics?.sizeOnDisk ?? 0 : (media as RadarrMovie).sizeOnDisk ?? 0;
}

/** The root folder a path lives in, longest match first. */
function rootOf(path: string, roots: RootFolder[]): RootFolder | undefined {
    const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
    return [...roots].sort((a, b) => b.path.length - a.path.length).find(r => norm(path).startsWith(norm(r.path)));
}

/** The media's folder moved under another root folder, keeping its own folder name. */
function pathUnder(root: RootFolder, path: string): string {
    const folder = path.split(/[\\/]/).filter(Boolean).pop() ?? "";
    const sep = root.path.includes("\\") ? "\\" : "/";
    return `${root.path.replace(/[\\/]+$/, "")}${sep}${folder}`;
}

function MediaHeading({svc, media, title}: { svc: ArrService; media: Media; title: string }) {
    const poster = arrPoster((media as SonarrSeries).images);
    return (
        <ModalHeader className="flex items-center gap-3 pr-12">
            <div className="w-10 aspect-[2/3] shrink-0 rounded-small overflow-hidden bg-content2 flex items-center justify-center">
                {poster ? <img src={poster} alt="" referrerPolicy="no-referrer" className="w-full h-full object-cover"/> : <Icon icon="mdi:filmstrip" width="18" className="text-default-400"/>}
            </div>
            <div className="min-w-0">
                <p className="truncate">{title}</p>
                <p className="text-sm font-normal text-default-500 truncate">{media.title} · {ARR_NAME[svc]}</p>
            </div>
        </ModalHeader>
    );
}

function Row({label, hint, htmlFor, children}: { label: string; hint?: ReactNode; htmlFor?: string; children: ReactNode }) {
    return (
        <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-6 py-3 border-b border-white/5 last:border-0">
            <div className="flex-1 min-w-0">
                <label htmlFor={htmlFor} className="font-medium text-sm">{label}</label>
                {hint && <div className="text-xs text-default-500 mt-0.5">{hint}</div>}
            </div>
            <div className="sm:w-64 shrink-0">{children}</div>
        </div>
    );
}

function selectOne(onChange: (v: string) => void) {
    return (keys: "all" | Set<React.Key>) => {
        const next = keys === "all" ? undefined : Array.from(keys)[0];
        if (next !== undefined) onChange(String(next));
    };
}

/* Edit ──────────────────────────────────────────────────────────────────── */

/** Edit a series or movie in Sonarr or Radarr (admin only). */
export function EditArrModal({svc, media, onClose}: { svc: ArrService; media: Media; onClose: () => void }) {
    const sonarr = svc === "sonarr";
    const sonarrProfiles = useSonarrProfiles();
    const radarrProfiles = useRadarrProfiles();
    const sonarrRoots = useSonarrRootFolders();
    const radarrRoots = useRadarrRootFolders();
    const profiles = (sonarr ? sonarrProfiles.data : radarrProfiles.data) ?? [];
    const roots = (sonarr ? sonarrRoots.data : radarrRoots.data) ?? [];
    const {data: tags = []} = useArrTags(svc);
    const {update, createTag} = useArrMediaEdits(svc);

    const [draft, setDraft] = useState<Media>(media);
    const [moveFiles, setMoveFiles] = useState(true);
    const [newTag, setNewTag] = useState("");
    const set = (changes: Partial<SonarrSeries & RadarrMovie>) => setDraft(d => ({...d, ...changes}) as Media);

    const currentRoot = useMemo(() => rootOf(draft.path, roots), [draft.path, roots]);
    const pathChanged = draft.path !== media.path;
    const changed = JSON.stringify(draft) !== JSON.stringify(media);
    const draftTags = draft.tags ?? [];

    const addTag = () => {
        const label = newTag.trim();
        if (!label) return;
        const existing = tags.find(t => t.label.toLowerCase() === label.toLowerCase().replace(/\s+/g, "-"));
        if (existing) {
            if (!draftTags.includes(existing.id)) set({tags: [...draftTags, existing.id]});
            setNewTag("");
            return;
        }
        createTag.mutate(label, {
            onSuccess: (tag) => {
                set({tags: [...draftTags, tag.id]});
                setNewTag("");
            },
        });
    };

    return (
        <Modal isOpen onClose={onClose} size="2xl" backdrop="blur" scrollBehavior="inside" isDismissable={!changed}>
            <ModalContent>
                <MediaHeading svc={svc} media={media} title={sonarr ? "Edit series" : "Edit movie"}/>
                <ModalBody className="py-0">
                    <Row label="Monitored" hint={`${ARR_NAME[svc]} only searches for and upgrades monitored ${sonarr ? "episodes" : "movies"}.`} htmlFor="arr-monitored">
                        <Switch id="arr-monitored" aria-label="Monitored" isSelected={draft.monitored} onValueChange={(monitored) => set({monitored})}/>
                    </Row>
                    {sonarr && (
                        <Row label="Monitor new seasons" hint="Whether seasons added later are monitored." htmlFor="arr-new-seasons">
                            <Select id="arr-new-seasons" aria-label="Monitor new seasons" size="sm"
                                    selectedKeys={[(draft as SonarrSeries).monitorNewItems ?? "all"]}
                                    onSelectionChange={selectOne((v) => set({monitorNewItems: v as "all" | "none"}))}>
                                <SelectItem key="all">All seasons</SelectItem>
                                <SelectItem key="none">None</SelectItem>
                            </Select>
                        </Row>
                    )}
                    <Row label="Quality profile" htmlFor="arr-profile">
                        <Select id="arr-profile" aria-label="Quality profile" size="sm"
                                selectedKeys={[String(draft.qualityProfileId)]}
                                onSelectionChange={selectOne((v) => set({qualityProfileId: Number(v)}))}>
                            {profiles.map(p => <SelectItem key={String(p.id)}>{p.name}</SelectItem>)}
                        </Select>
                    </Row>
                    {sonarr ? (
                        <>
                            <Row label="Series type" hint="Daily and anime change how episodes are numbered and searched." htmlFor="arr-series-type">
                                <Select id="arr-series-type" aria-label="Series type" size="sm"
                                        selectedKeys={[(draft as SonarrSeries).seriesType]}
                                        onSelectionChange={selectOne((v) => set({seriesType: v}))}>
                                    <SelectItem key="standard">Standard</SelectItem>
                                    <SelectItem key="daily">Daily</SelectItem>
                                    <SelectItem key="anime">Anime</SelectItem>
                                </Select>
                            </Row>
                            <Row label="Season folders" hint="Keep each season in its own folder." htmlFor="arr-season-folders">
                                <Switch id="arr-season-folders" aria-label="Season folders" isSelected={(draft as SonarrSeries).seasonFolder}
                                        onValueChange={(seasonFolder) => set({seasonFolder})}/>
                            </Row>
                        </>
                    ) : (
                        <Row label="Minimum availability" hint="When Radarr starts searching for the movie." htmlFor="arr-availability">
                            <Select id="arr-availability" aria-label="Minimum availability" size="sm"
                                    selectedKeys={[(draft as RadarrMovie).minimumAvailability]}
                                    onSelectionChange={selectOne((v) => set({minimumAvailability: v}))}>
                                <SelectItem key="announced">Announced</SelectItem>
                                <SelectItem key="inCinemas">In cinemas</SelectItem>
                                <SelectItem key="released">Released</SelectItem>
                            </Select>
                        </Row>
                    )}
                    <Row
                        label="Root folder"
                        htmlFor="arr-root"
                        hint={<span className="font-mono break-all">{draft.path}</span>}
                    >
                        <Select id="arr-root" aria-label="Root folder" size="sm"
                                selectedKeys={currentRoot ? [currentRoot.path] : []}
                                onSelectionChange={selectOne((v) => {
                                    const root = roots.find(r => r.path === v);
                                    if (root) set({path: pathUnder(root, media.path), rootFolderPath: root.path});
                                })}>
                            {roots.map(r => (
                                <SelectItem key={r.path} textValue={r.path} description={`${formatFileSize(r.freeSpace)} free`}>{r.path}</SelectItem>
                            ))}
                        </Select>
                    </Row>
                    {pathChanged && (
                        <div className="rounded-medium bg-warning/10 px-3 py-2 my-2">
                            <Checkbox id="arr-move-files" isSelected={moveFiles} onValueChange={setMoveFiles} size="sm">
                                Move the files to the new folder
                            </Checkbox>
                            <p className="text-xs text-default-500 mt-1 ml-7">
                                {moveFiles ? `${ARR_NAME[svc]} moves the existing files.` : `Only the path in ${ARR_NAME[svc]} changes; move the files yourself.`}
                            </p>
                        </div>
                    )}
                    <Row label="Tags" hint="Tags link the item to indexers, delay profiles and notifications." htmlFor="arr-new-tag">
                        <div className="flex flex-col gap-2">
                            {draftTags.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                    {draftTags.map(id => (
                                        <Chip key={id} size="sm" variant="flat" onClose={() => set({tags: draftTags.filter(t => t !== id)})}>
                                            {tags.find(t => t.id === id)?.label ?? `#${id}`}
                                        </Chip>
                                    ))}
                                </div>
                            )}
                            <form className="flex gap-2" onSubmit={(e) => {
                                e.preventDefault();
                                addTag();
                            }}>
                                <Input id="arr-new-tag" aria-label="Add a tag" size="sm" placeholder="Add a tag" value={newTag} onValueChange={setNewTag}
                                       list="arr-tag-options"/>
                                <Button type="submit" size="sm" variant="flat" isDisabled={!newTag.trim()} isLoading={createTag.isPending}>Add</Button>
                                <datalist id="arr-tag-options">
                                    {tags.filter(t => !draftTags.includes(t.id)).map(t => <option key={t.id} value={t.label}/>)}
                                </datalist>
                            </form>
                        </div>
                    </Row>
                </ModalBody>
                <ModalFooter className="items-center">
                    {changed && <p className="text-xs text-default-500 mr-auto">Unsaved changes</p>}
                    <Button variant="light" onPress={onClose}>{changed ? "Cancel" : "Close"}</Button>
                    <Button color="primary" isDisabled={!changed} isLoading={update.isPending}
                            onPress={() => update.mutate({media: draft, moveFiles: pathChanged && moveFiles}, {onSuccess: onClose})}>
                        Save
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}

/* Delete ────────────────────────────────────────────────────────────────── */

/** Remove a series or movie from Sonarr or Radarr, optionally with its files (admin only). */
export function DeleteArrModal({svc, media, onClose, onDeleted}: { svc: ArrService; media: Media; onClose: () => void; onDeleted?: () => void }) {
    const {remove} = useArrMediaEdits(svc);
    const [deleteFiles, setDeleteFiles] = useState(false);
    const [addExclusion, setAddExclusion] = useState(false);
    const size = sizeOnDisk(svc, media);
    const noun = svc === "sonarr" ? "series" : "movie";

    return (
        <Modal isOpen onClose={onClose} size="lg" backdrop="blur">
            <ModalContent>
                <MediaHeading svc={svc} media={media} title={`Delete ${noun}?`}/>
                <ModalBody className="gap-3">
                    <p className="text-sm text-default-500">
                        {ARR_NAME[svc]} stops tracking {media.title}: no more searches, upgrades or imports.
                        {!deleteFiles && " The files stay on disk, so Plex keeps showing it."}
                    </p>
                    <div className="flex flex-col gap-3 rounded-large bg-content2 p-3">
                        <Checkbox id="arr-delete-files" isSelected={deleteFiles} onValueChange={setDeleteFiles} color="danger">
                            <span className="text-sm">Delete the files from disk</span>
                        </Checkbox>
                        <p className="text-xs text-default-500 -mt-2 ml-7 break-all">
                            <span className="font-mono">{media.path}</span>
                            {size > 0 && ` · ${formatFileSize(size)}`}
                        </p>
                        <Checkbox id="arr-add-exclusion" isSelected={addExclusion} onValueChange={setAddExclusion}>
                            <span className="text-sm">Don't add it again from import lists</span>
                        </Checkbox>
                    </div>
                    {deleteFiles && (
                        <p className="text-sm text-danger flex items-center gap-1.5">
                            <Icon icon="mdi:alert-outline" width="18" className="shrink-0"/>
                            The files are deleted for good and can't be recovered.
                        </p>
                    )}
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button
                        color="danger"
                        isLoading={remove.isPending}
                        startContent={remove.isPending ? undefined : <Icon icon="mdi:trash-can-outline" width="18"/>}
                        onPress={() => remove.mutate(
                            {id: media.id, title: media.title, opts: {deleteFiles, addExclusion}},
                            {onSuccess: () => {
                                onClose();
                                onDeleted?.();
                            }},
                        )}
                    >
                        {deleteFiles ? "Delete with files" : `Delete ${noun}`}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}


