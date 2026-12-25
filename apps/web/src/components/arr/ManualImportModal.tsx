import {useEffect, useMemo, useState} from "react";
import {
    Autocomplete,
    AutocompleteItem,
    Button,
    Checkbox,
    Input,
    Modal,
    ModalBody,
    ModalContent,
    ModalFooter,
    ModalHeader,
    Radio,
    RadioGroup,
    Select,
    SelectItem,
    Spinner,
} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useManualImport, useManualImportCandidates, useQualityDefinitions} from "../../hooks/useArr.ts";
import {useRadarrMovies, useSonarrEpisodes, useSonarrSeries} from "@playarr/core";
import {ARR_NAME, type ArrService, type ImportMode} from "@playarr/core";
import {formatFileSize} from "../../lib/utils.ts";
import type {ArrManualImportItem, ArrQualityDefinition} from "@playarr/core";

/** The choices for one file, starting from what the arr detected. */
interface Draft {
    selected: boolean;
    seriesId?: number;
    seasonNumber?: number;
    episodeIds: number[];
    movieId?: number;
    qualityId?: number;
    releaseGroup: string;
}

function initialDraft(item: ArrManualImportItem): Draft {
    const mapped = !!(item.movie || (item.series && item.episodes?.length));
    return {
        selected: mapped && !(item.rejections?.length),
        seriesId: item.series?.id,
        seasonNumber: item.seasonNumber ?? item.episodes?.[0]?.seasonNumber,
        episodeIds: item.episodes?.map(e => e.id) ?? [],
        movieId: item.movie?.id,
        qualityId: item.quality?.quality.id,
        releaseGroup: item.releaseGroup ?? "",
    };
}

function isMapped(svc: ArrService, d: Draft): boolean {
    return svc === "sonarr" ? !!d.seriesId && d.episodeIds.length > 0 : !!d.movieId;
}

/** The ManualImport command's entry for one file. */
function importFile(svc: ArrService, item: ArrManualImportItem, d: Draft, qualities: ArrQualityDefinition[]): Record<string, unknown> {
    const def = qualities.find(q => q.quality.id === d.qualityId);
    const quality = def && def.quality.id !== item.quality?.quality.id
        ? {quality: def.quality, revision: item.quality?.revision ?? {version: 1, real: 0, isRepack: false}}
        : item.quality;
    const common = {
        path: item.path,
        folderName: item.folderName,
        quality,
        languages: item.languages ?? [],
        releaseGroup: d.releaseGroup || undefined,
        downloadId: item.downloadId,
        indexerFlags: item.indexerFlags ?? 0,
    };
    return svc === "sonarr"
        ? {...common, seriesId: d.seriesId, episodeIds: d.episodeIds, releaseType: item.releaseType}
        : {...common, movieId: d.movieId};
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Season and episode pickers for one file; loads that series' episodes. */
function EpisodePicker({draft, onChange, label}: { draft: Draft; onChange: (d: Partial<Draft>) => void; label: string }) {
    const {data: episodes = [], isLoading} = useSonarrEpisodes(draft.seriesId);
    const seasons = useMemo(() => [...new Set(episodes.map(e => e.seasonNumber))].sort((a, b) => a - b), [episodes]);
    const inSeason = episodes.filter(e => e.seasonNumber === draft.seasonNumber).sort((a, b) => a.episodeNumber - b.episodeNumber);
    return (
        <div className="flex gap-2">
            <Select aria-label={`Season for ${label}`} size="sm" className="w-28 shrink-0" placeholder="Season"
                    isDisabled={!draft.seriesId} isLoading={isLoading}
                    selectedKeys={draft.seasonNumber !== undefined ? [String(draft.seasonNumber)] : []}
                    onSelectionChange={(keys) => {
                        const k = keys === "all" ? undefined : Array.from(keys)[0];
                        if (k !== undefined) onChange({seasonNumber: Number(k), episodeIds: []});
                    }}>
                {seasons.map(s => <SelectItem key={String(s)}>{s === 0 ? "Specials" : `Season ${s}`}</SelectItem>)}
            </Select>
            <Select aria-label={`Episodes for ${label}`} size="sm" className="flex-1 min-w-0" placeholder="Episodes"
                    selectionMode="multiple" isDisabled={draft.seasonNumber === undefined}
                    selectedKeys={draft.episodeIds.map(String)}
                    onSelectionChange={(keys) => {
                        if (keys !== "all") onChange({episodeIds: Array.from(keys).map(Number)});
                    }}
                    renderValue={(items) => items.map(i => {
                        const ep = inSeason.find(e => String(e.id) === i.key);
                        return ep ? `E${pad(ep.episodeNumber)}` : "";
                    }).join(", ")}>
                {inSeason.map(e => (
                    <SelectItem key={String(e.id)} textValue={`E${pad(e.episodeNumber)} ${e.title}`}>
                        E{pad(e.episodeNumber)} · {e.title}
                    </SelectItem>
                ))}
            </Select>
        </div>
    );
}

/** One array for "nothing yet", so the effect on `items` doesn't run on every render. */
const NO_ITEMS: never[] = [];

/**
 * Map files in a download or folder to the right series and episodes or
 * movie, set quality and release group, and import them. Owner only.
 */
export default function ManualImportModal({svc, downloadId, title, onClose}: {
    svc: ArrService;
    /** Start with this download's files; without it the owner types a folder. */
    downloadId?: string;
    title?: string;
    onClose: () => void;
}) {
    const [folderInput, setFolderInput] = useState("");
    const [folder, setFolder] = useState<string | null>(null);
    const source = downloadId ? {downloadId} : folder ? {folder} : null;
    const {data: items = NO_ITEMS, isLoading, isError, error, isFetching} = useManualImportCandidates(svc, source);
    const {data: qualities = []} = useQualityDefinitions(svc);
    const {data: series = []} = useSonarrSeries();
    const {data: movies = []} = useRadarrMovies();
    const importer = useManualImport(svc);
    const [drafts, setDrafts] = useState<Record<number, Draft>>({});
    const [mode, setMode] = useState<ImportMode>("move");

    useEffect(() => {
        setDrafts(Object.fromEntries(items.map(i => [i.id, initialDraft(i)])));
    }, [items]);

    const update = (id: number, changes: Partial<Draft>) => setDrafts(d => ({...d, [id]: {...d[id], ...changes}}));
    const chosen = items.filter(i => drafts[i.id]?.selected);
    const unmapped = chosen.filter(i => !isMapped(svc, drafts[i.id]));
    const allSelected = items.length > 0 && chosen.length === items.length;
    const sortedSeries = useMemo(() => [...series].sort((a, b) => a.title.localeCompare(b.title)), [series]);
    const sortedMovies = useMemo(() => [...movies].sort((a, b) => a.title.localeCompare(b.title)), [movies]);
    const name = ARR_NAME[svc];

    return (
        <Modal isOpen onClose={onClose} size="5xl" backdrop="blur" scrollBehavior="inside" isDismissable={false}>
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5 pr-12">
                    Manual import
                    <span className="text-sm font-normal text-default-500 truncate">
                        {title ?? (folder ? folder : `Import files from a folder with ${name}`)}
                    </span>
                </ModalHeader>
                <ModalBody className="gap-3">
                    {!downloadId && (
                        <form className="flex gap-2 items-end" onSubmit={(e) => {
                            e.preventDefault();
                            setFolder(folderInput.trim() || null);
                        }}>
                            <Input id="manual-import-folder" label="Folder on the server" labelPlacement="outside" size="sm"
                                   placeholder="/downloads/complete/Some.Release" value={folderInput} onValueChange={setFolderInput}
                                   description={`A path ${name} can read.`} className="flex-1"/>
                            <Button type="submit" size="sm" color="primary" variant="flat" isDisabled={!folderInput.trim()}
                                    isLoading={isFetching && !!folder} className="mb-6">
                                Find files
                            </Button>
                        </form>
                    )}

                    {!source ? null : isLoading ? (
                        <div className="flex justify-center py-12"><Spinner/></div>
                    ) : isError ? (
                        <p className="text-sm text-danger py-6 text-center">{error instanceof Error ? error.message : "Could not read the files"}</p>
                    ) : items.length === 0 ? (
                        <div className="flex flex-col items-center text-center py-12 gap-2">
                            <Icon icon="mdi:file-search-outline" width="36" className="text-default-400"/>
                            <p className="font-semibold">No importable files</p>
                            <p className="text-sm text-default-500">{name} found no video files here that aren't already in the library.</p>
                        </div>
                    ) : (
                        <div className="flex flex-col">
                            <div className="hidden md:grid grid-cols-[28px_minmax(0,1.3fr)_minmax(0,1.6fr)_150px_120px] gap-3 px-2 pb-2 text-xs text-default-500 border-b border-white/5">
                                <Checkbox aria-label="Select all files" size="sm" isSelected={allSelected}
                                          isIndeterminate={!allSelected && chosen.length > 0}
                                          onValueChange={(on) => setDrafts(d => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, {...v, selected: on}])))}/>
                                <span>File</span>
                                <span>{svc === "sonarr" ? "Series and episodes" : "Movie"}</span>
                                <span>Quality</span>
                                <span>Release group</span>
                            </div>
                            {items.map(item => {
                                const d = drafts[item.id];
                                if (!d) return null;
                                const label = item.relativePath ?? item.name ?? item.path;
                                return (
                                    <div key={item.id} className="grid grid-cols-[28px_minmax(0,1fr)] md:grid-cols-[28px_minmax(0,1.3fr)_minmax(0,1.6fr)_150px_120px] gap-3 items-start px-2 py-3 border-b border-white/5 last:border-0">
                                        <Checkbox aria-label={`Import ${label}`} size="sm" className="mt-1" isSelected={d.selected}
                                                  onValueChange={(selected) => update(item.id, {selected})}/>
                                        <div className="min-w-0">
                                            <p className="text-sm font-medium break-all">{label}</p>
                                            <p className="text-xs text-default-500">{formatFileSize(item.size)}</p>
                                            {item.rejections?.map(r => (
                                                <p key={r.reason} className={`text-xs flex gap-1 mt-1 ${r.type === "permanent" ? "text-danger" : "text-warning"}`}>
                                                    <Icon icon="mdi:alert-circle-outline" width="14" className="shrink-0 mt-px"/>
                                                    <span>{r.reason}</span>
                                                </p>
                                            ))}
                                        </div>
                                        <div className="col-start-2 md:col-start-auto min-w-0 flex flex-col gap-2">
                                            {svc === "sonarr" ? (
                                                <>
                                                    <Autocomplete aria-label={`Series for ${label}`} size="sm" placeholder="Series"
                                                                  selectedKey={d.seriesId ? String(d.seriesId) : null}
                                                                  onSelectionChange={(k) => update(item.id, {seriesId: k ? Number(k) : undefined, seasonNumber: undefined, episodeIds: []})}>
                                                        {sortedSeries.map(s => <AutocompleteItem key={String(s.id)}>{s.title}</AutocompleteItem>)}
                                                    </Autocomplete>
                                                    <EpisodePicker draft={d} label={label} onChange={(c) => update(item.id, c)}/>
                                                </>
                                            ) : (
                                                <Autocomplete aria-label={`Movie for ${label}`} size="sm" placeholder="Movie"
                                                              selectedKey={d.movieId ? String(d.movieId) : null}
                                                              onSelectionChange={(k) => update(item.id, {movieId: k ? Number(k) : undefined})}>
                                                    {sortedMovies.map(m => (
                                                        <AutocompleteItem key={String(m.id)} textValue={`${m.title} ${m.year ?? ""}`}>
                                                            {m.title}{m.year ? ` (${m.year})` : ""}
                                                        </AutocompleteItem>
                                                    ))}
                                                </Autocomplete>
                                            )}
                                        </div>
                                        <Select aria-label={`Quality for ${label}`} size="sm" className="col-start-2 md:col-start-auto" placeholder="Quality"
                                                selectedKeys={d.qualityId !== undefined ? [String(d.qualityId)] : []}
                                                onSelectionChange={(keys) => {
                                                    const k = keys === "all" ? undefined : Array.from(keys)[0];
                                                    if (k !== undefined) update(item.id, {qualityId: Number(k)});
                                                }}>
                                            {qualities.map(q => <SelectItem key={String(q.quality.id)}>{q.title || q.quality.name}</SelectItem>)}
                                        </Select>
                                        <Input aria-label={`Release group for ${label}`} size="sm" className="col-start-2 md:col-start-auto" placeholder="Group"
                                               value={d.releaseGroup} onValueChange={(releaseGroup) => update(item.id, {releaseGroup})}/>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </ModalBody>
                <ModalFooter className="flex-wrap items-center gap-3">
                    <RadioGroup aria-label="Import mode" orientation="horizontal" size="sm" value={mode}
                                onValueChange={(v) => setMode(v as ImportMode)} className="mr-auto">
                        <Radio value="move" description="Frees the download folder">Move</Radio>
                        <Radio value="copy" description="Keeps torrents seeding">Copy</Radio>
                    </RadioGroup>
                    {unmapped.length > 0 && (
                        <p className="text-xs text-warning w-full sm:w-auto">
                            Choose {svc === "sonarr" ? "a series and episodes" : "a movie"} for {unmapped.length} selected {unmapped.length === 1 ? "file" : "files"}
                        </p>
                    )}
                    <Button variant="light" onPress={onClose}>Cancel</Button>
                    <Button color="primary" isDisabled={chosen.length === 0 || unmapped.length > 0} isLoading={importer.isPending}
                            onPress={() => importer.mutate(
                                {files: chosen.map(i => importFile(svc, i, drafts[i.id], qualities)), mode},
                                {onSuccess: onClose},
                            )}>
                        Import {chosen.length > 0 ? `${chosen.length} ${chosen.length === 1 ? "file" : "files"}` : ""}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}
