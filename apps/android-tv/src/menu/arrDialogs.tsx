// The item menu's Sonarr and Radarr panels, the TV's versions of the phone's
// (apps/mobile/src/item/dialogs.tsx): manual search, history, files,
// renaming, editing and deleting the title there. Deleting a file or the
// title asks first, with Cancel focused.
import {useState} from "react";
import {Text, View} from "react-native";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {
    api, ARR_NAME, arrApi, type ArrService, type RadarrMovie, type ReleaseResource, type SonarrSeries, useRadarrProfiles, useRadarrReleases,
    useSonarrProfiles, useSonarrReleases,
} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Dialog, toast} from "@playarr/ui-native";
import {ARR_HISTORY_EVENTS, formatBytes, releaseAge, sortReleases} from "@playarr/app-native";
import {textStyle} from "../Page";
import {Busy, Check, Choice, errorText, Group, Note, Panel, Row, Spinner} from "./parts";

const err = (e: unknown) => toast.error(errorText(e));

export type SearchTarget = { radarrMovieId?: number; sonarrSeriesId?: number; sonarrSeasonNumber?: number; sonarrEpisodeId?: number };
type ArrMedia = SonarrSeries | RadarrMovie;

export function ReleasesDialog({svc, target, title, onClose}: { svc: ArrService; target: SearchTarget; title: string; onClose: () => void }) {
    const movies = useRadarrReleases(svc === "radarr" ? target.radarrMovieId ?? null : null);
    const shows = useSonarrReleases(svc === "sonarr" ? {
        episodeId: target.sonarrEpisodeId, seriesId: target.sonarrSeriesId, seasonNumber: target.sonarrSeasonNumber,
    } : null);
    const q = svc === "radarr" ? movies : shows;
    const grab = useMutation({
        mutationFn: (r: ReleaseResource) => api.post(`/${svc}/release`, {guid: r.guid, indexerId: r.indexerId}),
        onSuccess: (_, r) => toast.success(`Grabbed ${r.title}`),
        onError: err,
    });
    const releases = sortReleases(q.data);
    return (
        <Panel title={`Search: ${title}`} onClose={onClose}>
            {q.isLoading ? <Busy/> : q.error ? <Note tone="danger">{errorText(q.error)}</Note> : (
                <>
                    {releases.length ? <Note>Press OK on a release to grab it.</Note> : null}
                    {releases.map((r, i) => (
                        <Row key={r.guid} icon={r.approved ? "mdi:download" : "mdi:download-off-outline"} iconColor={r.approved ? colors.primary.DEFAULT : undefined}
                             title={r.title} hasTVPreferredFocus={i === 0}
                             detail={[
                                 [r.quality?.quality?.name, formatBytes(r.size), releaseAge(r), r.indexer,
                                     r.protocol === "torrent" && r.seeders != null ? `${r.seeders} seeders` : null].filter(Boolean).join(" · "),
                                 !r.approved && r.rejections?.length ? r.rejections.join("; ") : null,
                             ].filter(Boolean).join("\n")}
                             right={grab.isPending && grab.variables?.guid === r.guid ? <Spinner/> : null}
                             onPress={() => !grab.isPending && grab.mutate(r)}/>
                    ))}
                </>
            )}
            {!q.isLoading && !q.error && !releases.length ? <Note>No releases found.</Note> : null}
        </Panel>
    );
}

export function HistoryDialog({svc, mediaId, title, onClose}: { svc: ArrService; mediaId: number; title: string; onClose: () => void }) {
    const {data, isLoading, error} = useQuery({
        queryKey: [svc, "history", mediaId],
        queryFn: () => arrApi.history(svc, 1, 50, "all", mediaId),
    });
    return (
        <Panel title={`History: ${title}`} onClose={onClose}>
            {isLoading ? <Busy/> : error ? <Note tone="danger">{errorText(error)}</Note> : (data?.records ?? []).map((h, i) => {
                const e = ARR_HISTORY_EVENTS[h.eventType] ?? {label: h.eventType, icon: "mdi:history"};
                return (
                    <Row key={h.id} icon={e.icon} title={e.label} hasTVPreferredFocus={i === 0}
                         detail={[h.sourceTitle, h.quality?.quality?.name, new Date(h.date).toLocaleString()].filter(Boolean).join("\n")}/>
                );
            })}
            {!isLoading && !error && !data?.records.length ? <Note>Nothing yet.</Note> : null}
        </Panel>
    );
}

export function ArrEditDialog({svc, media, onClose}: { svc: ArrService; media: ArrMedia; onClose: () => void }) {
    const qc = useQueryClient();
    const sonarrProfiles = useSonarrProfiles(svc === "sonarr");
    const radarrProfiles = useRadarrProfiles(svc === "radarr");
    const profiles = (svc === "sonarr" ? sonarrProfiles : radarrProfiles).data ?? [];
    const [monitored, setMonitored] = useState(media.monitored);
    const [profile, setProfile] = useState(media.qualityProfileId);
    const save = useMutation({
        mutationFn: (): Promise<unknown> => svc === "sonarr"
            ? arrApi.updateSeries({...(media as SonarrSeries), monitored, qualityProfileId: profile}, false)
            : arrApi.updateMovie({...(media as RadarrMovie), monitored, qualityProfileId: profile}, false),
        onSuccess: () => {
            toast.success("Saved");
            void qc.invalidateQueries({queryKey: [svc]});
            onClose();
        },
        onError: err,
    });
    return (
        <Panel title={`Edit in ${ARR_NAME[svc]}`} onClose={onClose}
               actions={<Button color="primary" isLoading={save.isPending} onPress={() => save.mutate()}>Save</Button>}>
            <Check title="Monitored" detail={`${ARR_NAME[svc]} looks for new and better releases`} on={monitored} hasTVPreferredFocus
                   onPress={() => setMonitored(v => !v)}/>
            <Group title="Quality profile"/>
            {profiles.map(p => <Choice key={p.id} title={p.name} on={p.id === profile} onPress={() => setProfile(p.id)}/>)}
        </Panel>
    );
}

export function ArrDeleteDialog({svc, media, onClose}: { svc: ArrService; media: ArrMedia; onClose: () => void }) {
    const qc = useQueryClient();
    const [deleteFiles, setDeleteFiles] = useState(false);
    const [addExclusion, setAddExclusion] = useState(false);
    const noun = svc === "sonarr" ? "series" : "movie";
    const remove = useMutation({
        mutationFn: () => arrApi.deleteMedia(svc, media.id, {deleteFiles, addExclusion}),
        onSuccess: () => {
            toast.success(`Deleted ${media.title} from ${ARR_NAME[svc]}`);
            void qc.invalidateQueries({queryKey: [svc]});
            onClose();
        },
        onError: err,
    });
    return (
        <Dialog isOpen onClose={onClose} title={`Delete from ${ARR_NAME[svc]}?`}
                message={`${ARR_NAME[svc]} stops tracking ${media.title}.${!deleteFiles ? " The files stay on disk, so Plex keeps showing it." : ""}`}
                actions={[
                    {label: "Cancel", onPress: onClose, focusFirst: true},
                    {label: deleteFiles ? "Delete with files" : `Delete ${noun}`, primary: true, danger: true, isLoading: remove.isPending, onPress: () => remove.mutate()},
                ]}>
            <View style={{gap: 4}}>
                <Check title="Delete the files too" on={deleteFiles} onPress={() => setDeleteFiles(v => !v)}/>
                <Check title="Don't add it again from lists" on={addExclusion} onPress={() => setAddExclusion(v => !v)}/>
            </View>
        </Dialog>
    );
}

export function RenameDialog({svc, media, onClose}: { svc: ArrService; media: ArrMedia; onClose: () => void }) {
    const {data, isLoading, error} = useQuery({queryKey: [svc, "rename", media.id], queryFn: () => arrApi.renamePreview(svc, media.id)});
    const ids = (data ?? []).map(r => (r.episodeFileId ?? r.movieFileId)!).filter(id => id != null);
    const rename = useMutation({
        mutationFn: () => arrApi.rename(svc, media.id, ids),
        onSuccess: () => {
            toast.success(`Renaming ${ids.length} ${ids.length === 1 ? "file" : "files"}`);
            onClose();
        },
        onError: err,
    });
    return (
        <Panel title="Rename files" onClose={onClose}
               actions={<Button color="primary" isDisabled={!ids.length} isLoading={rename.isPending} onPress={() => rename.mutate()}>Rename</Button>}>
            {isLoading ? <Busy/> : error ? <Note tone="danger">{errorText(error)}</Note> : (data ?? []).map((r, i) => (
                <Row key={`${r.existingPath}`} icon="mdi:rename-outline" title={r.newPath ?? ""} detail={`Now: ${r.existingPath}`} hasTVPreferredFocus={i === 0}/>
            ))}
            {!isLoading && !error && !data?.length ? <Note>Every file already has the right name.</Note> : null}
        </Panel>
    );
}

export function FilesDialog({svc, media, onClose}: { svc: ArrService; media: ArrMedia; onClose: () => void }) {
    const qc = useQueryClient();
    const key = [svc, "files", media.id];
    const [asking, setAsking] = useState<{ id: number; name: string } | null>(null);
    const {data, isLoading, error} = useQuery({queryKey: key, queryFn: () => arrApi.files(svc, media.id)});
    const remove = useMutation({
        mutationFn: (id: number) => arrApi.deleteFiles(svc, [id]),
        onSuccess: () => {
            toast.success("File deleted");
            void qc.invalidateQueries({queryKey: key});
        },
        onError: err,
    });
    // A deleted file's row had focus: the rows start again as the list changes, with focus on the first
    const listed = (data ?? []).map(f => f.id).join(",");
    return (
        <>
            <Panel title="Files" onClose={onClose}>
                {data?.length ? <Note>Press OK on a file to delete it.</Note> : null}
                {isLoading ? <Busy/> : error ? <Note tone="danger">{errorText(error)}</Note> : (data ?? []).map((f, i) => {
                    const name = f.relativePath ?? f.path ?? `File ${f.id}`;
                    return (
                        <Row key={`${f.id}:${listed}`} icon="mdi:file-video-outline" title={name} hasTVPreferredFocus={i === 0}
                             detail={[f.quality?.quality?.name, formatBytes(f.size), f.releaseGroup, f.qualityCutoffNotMet ? "Below the cutoff" : null].filter(Boolean).join(" · ")}
                             right={remove.isPending && remove.variables === f.id ? <Spinner/> : null}
                             onPress={() => setAsking({id: f.id, name})}/>
                    );
                })}
                {!isLoading && !error && !data?.length ? <Note>No files.</Note> : null}
            </Panel>
            <Dialog isOpen={!!asking} onClose={() => setAsking(null)} title="Delete this file?"
                    message="It's deleted from the disk. This can't be undone."
                    actions={[
                        {label: "Cancel", onPress: () => setAsking(null), focusFirst: true},
                        {label: "Delete", primary: true, danger: true, onPress: () => {
                            if (asking) remove.mutate(asking.id);
                            setAsking(null);
                        }},
                    ]}>
                <Text className="text-default-500" style={textStyle("meta")} numberOfLines={2}>{asking?.name}</Text>
            </Dialog>
        </>
    );
}
