// Manual import on the TV, the phone's ManualImportSheet (the web's
// ManualImportModal), drawn in the section's place: the files of a download
// (or of a folder typed on the server), each ticked with OK and changed with
// the button beside it (series and episodes or a movie, quality, release
// group), then imported by moving or copying, after a confirm. Needs
// arr.manage, like the web.
import {useEffect, useMemo, useState} from "react";
import {View} from "react-native";
import {ARR_NAME, type ArrManualImportItem, type ArrService, type ImportMode, useRadarrMovies, useSonarrEpisodes, useSonarrSeries} from "@playarr/core";
import {Button} from "@playarr/ui-native";
import {
    formatBytes, initialManualDraft, isManualMapped, type ManualDraft, manualImportFile, useManualImport, useManualImportCandidates,
    useQualityDefinitions,
} from "@playarr/app-native";
import {ChoiceRow, Empty, Failed, Group, Loading, MultiChoiceRow, Note, Row, SectionPage, TextRow, useConfirm} from "../kit";
import {ListHead, Line, SelectBar, usePage} from "./ui";

// One empty list for every render, so the drafts aren't reset over and over while nothing has loaded
const NONE: ArrManualImportItem[] = [];
const pad = (n: number) => String(n).padStart(2, "0");
const fileLabel = (item: ArrManualImportItem) => item.relativePath ?? item.name ?? item.path;

/** One file's series and episodes or movie, quality and release group; changes go back to the list at once. */
function FilePage({svc, item, draft, onChange, series, movies, qualities}: {
    svc: ArrService;
    item: ArrManualImportItem;
    draft: ManualDraft;
    onChange: (changes: Partial<ManualDraft>) => void;
    series: { value: number; label: string }[];
    movies: { value: number; label: string }[];
    qualities: { value: number; label: string }[];
}) {
    const {data: episodes = [], isLoading} = useSonarrEpisodes(svc === "sonarr" ? draft.seriesId : undefined);
    const seasons = useMemo(() => [...new Set(episodes.map(e => e.seasonNumber))].sort((a, b) => a - b), [episodes]);
    const inSeason = episodes.filter(e => e.seasonNumber === draft.seasonNumber).sort((a, b) => a.episodeNumber - b.episodeNumber);
    return (
        <SectionPage title={fileLabel(item)} description={`${formatBytes(item.size)}. Changes apply to this file; Back returns to the list.`}>
            {item.rejections?.length ? item.rejections.map(r => <Note key={r.reason} tone={r.type === "permanent" ? "danger" : "warning"}>{r.reason}</Note>) : null}
            <Group>
                {/* The first row has focus as the page opens (OK on the list's button) */}
                <Row label="Import this file" chevron={false} hasTVPreferredFocus value={draft.selected ? "Yes" : "No"}
                     onPress={() => onChange({selected: !draft.selected})}/>
                {svc === "sonarr" ? (
                    <>
                        <ChoiceRow label="Series" value={draft.seriesId ?? null} options={series} placeholder="Choose a series"
                                   onChange={v => onChange({seriesId: v ?? undefined, seasonNumber: undefined, episodeIds: []})}/>
                        {draft.seriesId ? (isLoading ? <Loading/> : (
                            <>
                                <ChoiceRow label="Season" value={draft.seasonNumber ?? null} placeholder="Choose a season"
                                           options={seasons.map(s => ({value: s, label: s === 0 ? "Specials" : `Season ${s}`}))}
                                           onChange={v => onChange({seasonNumber: v ?? undefined, episodeIds: []})}/>
                                {draft.seasonNumber !== undefined ? (
                                    <MultiChoiceRow label="Episodes" value={draft.episodeIds}
                                                    options={inSeason.map(e => ({value: e.id, label: `E${pad(e.episodeNumber)} · ${e.title}`}))}
                                                    onChange={episodeIds => onChange({episodeIds})}/>
                                ) : null}
                            </>
                        )) : null}
                    </>
                ) : (
                    <ChoiceRow label="Movie" value={draft.movieId ?? null} options={movies} placeholder="Choose a movie"
                               onChange={v => onChange({movieId: v ?? undefined})}/>
                )}
                <ChoiceRow label="Quality" value={draft.qualityId ?? null} options={qualities} placeholder="As found"
                           onChange={v => onChange({qualityId: v ?? undefined})}/>
                <TextRow label="Release group" value={draft.releaseGroup} empty="None" webPath={false} onChange={releaseGroup => onChange({releaseGroup})}/>
            </Group>
            {draft.selected && !isManualMapped(svc, draft) ? (
                <Note tone="warning">Choose {svc === "sonarr" ? "a series and episodes" : "a movie"} to import this file.</Note>
            ) : null}
        </SectionPage>
    );
}

/** The manual import of a download (downloadId) or of a folder typed here. Back (or Cancel) closes it. */
export function ManualImport({svc, downloadId, title, onClose}: { svc: ArrService; downloadId?: string; title?: string; onClose: () => void }) {
    const [folder, setFolder] = useState<string | null>(null);
    const source = downloadId ? {downloadId} : folder ? {folder} : null;
    const {data, isLoading, isError, error, refetch} = useManualImportCandidates(svc, source);
    const items = data ?? NONE;
    const {data: qualityDefs = []} = useQualityDefinitions(svc);
    const {data: seriesData = []} = useSonarrSeries(svc === "sonarr");
    const {data: movieData = []} = useRadarrMovies(svc === "radarr");
    const importer = useManualImport(svc);
    const confirm = useConfirm();
    const [drafts, setDrafts] = useState<Record<number, ManualDraft>>({});
    const [mode, setMode] = useState<ImportMode>("move");
    const file = usePage<number>();

    useEffect(() => {
        setDrafts(Object.fromEntries(items.map(i => [i.id, initialManualDraft(i)])));
    }, [items]);

    const update = (id: number, changes: Partial<ManualDraft>) => setDrafts(d => ({...d, [id]: {...d[id], ...changes}}));
    const chosen = items.filter(i => drafts[i.id]?.selected);
    const unmapped = chosen.filter(i => !isManualMapped(svc, drafts[i.id]));
    const allSelected = items.length > 0 && chosen.length === items.length;
    const series = useMemo(() => [...seriesData].sort((a, b) => a.title.localeCompare(b.title)).map(s => ({value: s.id, label: s.title})), [seriesData]);
    const movies = useMemo(() => [...movieData].sort((a, b) => a.title.localeCompare(b.title))
        .map(m => ({value: m.id, label: `${m.title}${m.year ? ` (${m.year})` : ""}`})), [movieData]);
    const qualities = qualityDefs.map(q => ({value: q.quality.id, label: q.title || q.quality.name}));
    const name = ARR_NAME[svc];

    const opened = file.page !== null ? items.find(i => i.id === file.page) : undefined;
    if (opened && drafts[opened.id]) {
        return <FilePage svc={svc} item={opened} draft={drafts[opened.id]} onChange={c => update(opened.id, c)}
                         series={series} movies={movies} qualities={qualities}/>;
    }

    const start = () => confirm.ask({
        title: `Import ${chosen.length} ${chosen.length === 1 ? "file" : "files"}?`,
        message: mode === "copy" ? "The originals stay where they are." : "The files are moved into your library.",
        confirmLabel: "Import", danger: false,
        onConfirm: () => importer.mutate({files: chosen.map(i => manualImportFile(svc, i, drafts[i.id], qualityDefs)), mode}, {onSuccess: onClose}),
    });

    return (
        <SectionPage title="Manual import" description={title ?? folder ?? `Import files from a folder with ${name}.`}
                     actions={<Button variant="flat" icon="mdi:close" hasTVPreferredFocus={!file.used} onPress={onClose}>Cancel</Button>}
                     footer={items.length ? (
                         <SelectBar count={chosen.length} label={`${chosen.length} of ${items.length} files`}>
                             <Button color="primary" icon="mdi:file-import-outline" isLoading={importer.isPending}
                                     isDisabled={chosen.length === 0 || unmapped.length > 0} onPress={start}>
                                 {`Import${chosen.length ? ` ${chosen.length}` : ""}`}
                             </Button>
                         </SelectBar>
                     ) : undefined}>
            {!downloadId ? (
                <Group>
                    <TextRow label="Folder on the server" kind="path" value={folder ?? ""} placeholder="/downloads/complete/Some.Release"
                             detail={`A path ${name} can read. Done looks for files in it.`} empty="Choose a folder" what="the folder"
                             onChange={v => setFolder(v.trim() || null)}/>
                </Group>
            ) : null}
            {!source ? null : isLoading ? <Loading label="Reading the files…"/> : isError ? (
                <Failed title="Could not read the files" error={error} onRetry={() => void refetch()}/>
            ) : items.length === 0 ? (
                <Empty icon="mdi:file-search-outline" title="No importable files"
                       text={`${name} found no video files here that aren't already in the library.`}/>
            ) : (
                <>
                    <Group>
                        <ChoiceRow label="Import mode" value={mode} onChange={setMode}
                                   detail={mode === "move" ? "Frees the download folder." : "Keeps torrents seeding."}
                                   options={[{value: "move" as ImportMode, label: "Move"}, {value: "copy" as ImportMode, label: "Copy"}]}/>
                    </Group>
                    <View style={{gap: 6}}>
                        <ListHead title={`Files · ${items.length}`}>
                            <Button size="sm" variant="flat" onPress={() => setDrafts(d => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, {...v, selected: !allSelected}])))}>
                                {allSelected ? "Clear all" : "Select all"}
                            </Button>
                        </ListHead>
                        <Group>
                            {items.map(item => {
                                const d = drafts[item.id];
                                if (!d) return null;
                                const target = svc === "sonarr"
                                    ? [series.find(s => s.value === d.seriesId)?.label, d.episodeIds.length ? `${d.episodeIds.length} episode${d.episodeIds.length === 1 ? "" : "s"}` : null]
                                    : [movies.find(m => m.value === d.movieId)?.label];
                                const warnings = [
                                    ...(d.selected && !isManualMapped(svc, d) ? [`Choose ${svc === "sonarr" ? "a series and episodes" : "a movie"}`] : []),
                                    ...(item.rejections ?? []).map(r => r.reason),
                                ];
                                return (
                                    <View key={item.id} className="flex-row items-center gap-2">
                                        <View className="flex-1">
                                            <Line title={fileLabel(item)} check={d.selected} hasTVPreferredFocus={file.focusBack(String(item.id))}
                                                  meta={[formatBytes(item.size), ...target, qualities.find(q => q.value === d.qualityId)?.label]}
                                                  notes={warnings.length ? {lines: warnings, tone: item.rejections?.some(r => r.type === "permanent") ? "danger" : "warning"} : undefined}
                                                  onPress={() => update(item.id, {selected: !d.selected})}/>
                                        </View>
                                        <Button variant="flat" icon="mdi:pencil-outline" accessibilityLabel={`Change ${fileLabel(item)}`}
                                                onPress={() => file.open(item.id, String(item.id))}>Change</Button>
                                    </View>
                                );
                            })}
                        </Group>
                    </View>
                    {unmapped.length > 0 ? (
                        <Note tone="warning">
                            Choose {svc === "sonarr" ? "a series and episodes" : "a movie"} for {unmapped.length} selected {unmapped.length === 1 ? "file" : "files"}.
                        </Note>
                    ) : null}
                </>
            )}
            {confirm.dialog}
        </SectionPage>
    );
}
