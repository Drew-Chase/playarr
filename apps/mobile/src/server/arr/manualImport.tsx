// Manual import on the phone, as the web's ManualImportModal: the files of a
// download (or of a folder the owner types), each mapped to a series and its
// episodes or a movie, with quality and release group, then imported by
// moving or copying. Needs arr.manage, like the web.
import {useEffect, useMemo, useState} from "react";
import {ActivityIndicator, Alert, Text, View} from "react-native";
import {
    ARR_NAME, type ArrManualImportItem, type ArrQualityDefinition, type ArrService, type ImportMode, useRadarrMovies, useSonarrEpisodes,
    useSonarrSeries,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Input, Tabs} from "@playarr/ui-native";
import {formatBytes} from "../../media";
import {Check, Choose, ChooseMany, ScrollSheet} from "./common";
import {useManualImport, useManualImportCandidates, useQualityDefinitions} from "./hooks";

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

const isMapped = (svc: ArrService, d: Draft) => svc === "sonarr" ? !!d.seriesId && d.episodeIds.length > 0 : !!d.movieId;

/** The ManualImport command's entry for one file (as the web builds it). */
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

// One empty list for every render, so the drafts aren't reset over and over while nothing has loaded
const NONE: ArrManualImportItem[] = [];

const pad = (n: number) => String(n).padStart(2, "0");

function EpisodePicker({draft, onChange}: { draft: Draft; onChange: (d: Partial<Draft>) => void }) {
    const {data: episodes = [], isLoading} = useSonarrEpisodes(draft.seriesId);
    const seasons = useMemo(() => [...new Set(episodes.map(e => e.seasonNumber))].sort((a, b) => a - b), [episodes]);
    const inSeason = episodes.filter(e => e.seasonNumber === draft.seasonNumber).sort((a, b) => a.episodeNumber - b.episodeNumber);
    if (!draft.seriesId) return null;
    if (isLoading) return <ActivityIndicator color={colors.primary.DEFAULT}/>;
    return (
        <>
            <Choose label="Season" value={draft.seasonNumber !== undefined ? String(draft.seasonNumber) : ""}
                    choices={seasons.map(s => ({key: String(s), label: s === 0 ? "Specials" : `Season ${s}`}))}
                    onChange={v => onChange({seasonNumber: Number(v), episodeIds: []})}/>
            {draft.seasonNumber !== undefined ? (
                <ChooseMany label="Episodes" values={draft.episodeIds.map(String)}
                            choices={inSeason.map(e => ({key: String(e.id), label: `E${pad(e.episodeNumber)} · ${e.title}`}))}
                            onChange={v => onChange({episodeIds: v.map(Number)})}/>
            ) : null}
        </>
    );
}

export function ManualImportSheet({svc, downloadId, title, onClose}: { svc: ArrService; downloadId?: string; title?: string; onClose: () => void }) {
    const [folderInput, setFolderInput] = useState("");
    const [folder, setFolder] = useState<string | null>(null);
    const source = downloadId ? {downloadId} : folder ? {folder} : null;
    const {data, isLoading, isError, error, isFetching} = useManualImportCandidates(svc, source);
    const items = data ?? NONE;
    const {data: qualities = []} = useQualityDefinitions(svc);
    const {data: series = []} = useSonarrSeries(svc === "sonarr");
    const {data: movies = []} = useRadarrMovies(svc === "radarr");
    const importer = useManualImport(svc);
    const [drafts, setDrafts] = useState<Record<number, Draft>>({});
    const [mode, setMode] = useState<ImportMode>("move");
    const [open, setOpen] = useState<number | null>(null);

    useEffect(() => {
        setDrafts(Object.fromEntries(items.map(i => [i.id, initialDraft(i)])));
    }, [items]);

    const update = (id: number, changes: Partial<Draft>) => setDrafts(d => ({...d, [id]: {...d[id], ...changes}}));
    const chosen = items.filter(i => drafts[i.id]?.selected);
    const unmapped = chosen.filter(i => !isMapped(svc, drafts[i.id]));
    const allSelected = items.length > 0 && chosen.length === items.length;
    const seriesChoices = useMemo(() => [...series].sort((a, b) => a.title.localeCompare(b.title)).map(s => ({key: String(s.id), label: s.title})), [series]);
    const movieChoices = useMemo(() => [...movies].sort((a, b) => a.title.localeCompare(b.title))
        .map(m => ({key: String(m.id), label: `${m.title}${m.year ? ` (${m.year})` : ""}`})), [movies]);
    const qualityChoices = qualities.map(q => ({key: String(q.quality.id), label: q.title || q.quality.name}));
    const name = ARR_NAME[svc];

    const start = () => Alert.alert(`Import ${chosen.length} ${chosen.length === 1 ? "file" : "files"}?`,
        mode === "copy" ? "The originals stay where they are." : "The files are moved into your library.", [
            {text: "Cancel", style: "cancel"},
            {text: "Import", onPress: () => importer.mutate({files: chosen.map(i => importFile(svc, i, drafts[i.id], qualities)), mode}, {onSuccess: onClose})},
        ]);

    return (
        <ScrollSheet title="Manual import" onClose={onClose}
                     actions={items.length ? (
                         <>
                             <Button variant="flat" onPress={onClose}>Cancel</Button>
                             <Button color="primary" isDisabled={chosen.length === 0 || unmapped.length > 0} isLoading={importer.isPending} onPress={start}>
                                 {`Import${chosen.length ? ` ${chosen.length}` : ""}`}
                             </Button>
                         </>
                     ) : undefined}>
            <Text className="text-default-500 text-sm" numberOfLines={2}>{title ?? folder ?? `Import files from a folder with ${name}`}</Text>
            {!downloadId ? (
                <View className="gap-2">
                    <Input label="Folder on the server" placeholder="/downloads/complete/Some.Release" value={folderInput} onChangeText={setFolderInput}
                           autoCapitalize="none" autoCorrect={false} description={`A path ${name} can read.`}
                           onSubmitEditing={() => setFolder(folderInput.trim() || null)}/>
                    <Button size="sm" variant="flat" color="primary" icon="mdi:file-search-outline" isDisabled={!folderInput.trim()}
                            isLoading={isFetching && !!folder} onPress={() => setFolder(folderInput.trim() || null)}>Find files</Button>
                </View>
            ) : null}

            {!source ? null : isLoading ? <ActivityIndicator className="py-8" color={colors.primary.DEFAULT}/> : isError ? (
                <Text className="text-danger text-sm py-4 text-center">{error instanceof Error ? error.message : "Could not read the files"}</Text>
            ) : items.length === 0 ? (
                <View className="items-center py-8 gap-2">
                    <Icon icon="mdi:file-search-outline" size={36} color={colors.default[400]}/>
                    <Text className="text-foreground font-semibold">No importable files</Text>
                    <Text className="text-default-500 text-sm text-center">{name} found no video files here that aren't already in the library.</Text>
                </View>
            ) : (
                <>
                    <View className="flex-row items-center gap-3">
                        <Check on={allSelected} partial={chosen.length > 0} label="Select all files"
                               onPress={() => setDrafts(d => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, {...v, selected: !allSelected}])))}/>
                        <Text className="text-default-500 text-sm flex-1">{chosen.length} of {items.length} files</Text>
                    </View>
                    {items.map(item => {
                        const d = drafts[item.id];
                        if (!d) return null;
                        const label = item.relativePath ?? item.name ?? item.path;
                        const target = svc === "sonarr"
                            ? [seriesChoices.find(s => s.key === String(d.seriesId))?.label, d.episodeIds.length ? `${d.episodeIds.length} episode${d.episodeIds.length === 1 ? "" : "s"}` : null]
                            : [movieChoices.find(m => m.key === String(d.movieId))?.label];
                        const expanded = open === item.id;
                        return (
                            <View key={item.id} className="rounded-large border border-divider p-3 gap-2">
                                <View className="flex-row items-start gap-3">
                                    <Check on={d.selected} label={`Import ${label}`} onPress={() => update(item.id, {selected: !d.selected})}/>
                                    <View className="flex-1 gap-0.5">
                                        <Text className="text-foreground text-sm font-medium">{label}</Text>
                                        <Text className="text-default-500 text-xs">
                                            {[formatBytes(item.size), ...target, qualityChoices.find(q => q.key === String(d.qualityId))?.label].filter(Boolean).join(" · ")}
                                        </Text>
                                        {d.selected && !isMapped(svc, d) ? (
                                            <Text className="text-warning text-xs">Choose {svc === "sonarr" ? "a series and episodes" : "a movie"}</Text>
                                        ) : null}
                                        {item.rejections?.map(r => (
                                            <Text key={r.reason} className={`text-xs ${r.type === "permanent" ? "text-danger" : "text-warning"}`}>{r.reason}</Text>
                                        ))}
                                    </View>
                                    <Button size="sm" variant="light" pill icon={expanded ? "mdi:chevron-up" : "mdi:pencil-outline"}
                                            accessibilityLabel={`Change ${label}`} onPress={() => setOpen(expanded ? null : item.id)}/>
                                </View>
                                {expanded ? (
                                    <View className="gap-3 pt-1">
                                        {svc === "sonarr" ? (
                                            <>
                                                <Choose label="Series" searchable value={d.seriesId ? String(d.seriesId) : ""} choices={seriesChoices}
                                                        onChange={v => update(item.id, {seriesId: Number(v), seasonNumber: undefined, episodeIds: []})}/>
                                                <EpisodePicker draft={d} onChange={c => update(item.id, c)}/>
                                            </>
                                        ) : (
                                            <Choose label="Movie" searchable value={d.movieId ? String(d.movieId) : ""} choices={movieChoices}
                                                    onChange={v => update(item.id, {movieId: Number(v)})}/>
                                        )}
                                        <Choose label="Quality" value={d.qualityId !== undefined ? String(d.qualityId) : ""} choices={qualityChoices}
                                                onChange={v => update(item.id, {qualityId: Number(v)})}/>
                                        <Input label="Release group" placeholder="Group" value={d.releaseGroup} autoCapitalize="none" autoCorrect={false}
                                               onChangeText={releaseGroup => update(item.id, {releaseGroup})}/>
                                    </View>
                                ) : null}
                            </View>
                        );
                    })}
                    <View className="gap-1.5">
                        <Text className="text-default-600 text-xs font-medium">Import mode</Text>
                        <Tabs tabs={[{key: "move", title: "Move"}, {key: "copy", title: "Copy"}]} selected={mode} onChange={k => setMode(k as ImportMode)}/>
                        <Text className="text-default-500 text-xs">{mode === "move" ? "Frees the download folder." : "Keeps torrents seeding."}</Text>
                    </View>
                    {unmapped.length > 0 ? (
                        <Text className="text-warning text-xs">
                            Choose {svc === "sonarr" ? "a series and episodes" : "a movie"} for {unmapped.length} selected {unmapped.length === 1 ? "file" : "files"}
                        </Text>
                    ) : null}
                </>
            )}
        </ScrollSheet>
    );
}
