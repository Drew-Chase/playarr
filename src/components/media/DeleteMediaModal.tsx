import {useState} from "react";
import {Button, Checkbox, Modal, ModalBody, ModalContent, ModalFooter, ModalHeader, Radio, RadioGroup, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQueryClient} from "@tanstack/react-query";
import {toast} from "sonner";
import {useDeletionPreview} from "../../hooks/useArr.ts";
import {useSonarrEpisodes} from "../../hooks/useDiscover.ts";
import {ARR_NAME, arrApi, type ArrService} from "../../lib/arr.ts";
import {api} from "../../lib/api.ts";
import {plexApi} from "../../lib/plex.ts";
import {formatFileSize} from "../../lib/utils.ts";
import type {PlexMediaItem, RadarrMovie, SonarrSeries} from "../../lib/types.ts";

type ArrChoice = "keep" | "unmonitor" | "remove";

const NOUN: Record<string, string> = {movie: "movie", show: "show", season: "season", episode: "episode", artist: "artist", album: "album", track: "track"};

function errorText(err: unknown) {
    return err instanceof Error ? err.message : String(err);
}

/**
 * Delete a movie, show, season or episode and its files from disk through
 * Plex, and stop Sonarr or Radarr from downloading it again. Owner only.
 */
export default function DeleteMediaModal({item, arr, onClose, onDeleted}: {
    item: PlexMediaItem;
    /** The series or movie in Sonarr/Radarr, when there is one. */
    arr?: { svc: ArrService; media: SonarrSeries | RadarrMovie };
    onClose: () => void;
    onDeleted: () => void;
}) {
    const qc = useQueryClient();
    const {data: preview, isLoading, isError, error} = useDeletionPreview(item.ratingKey, true);
    const wholeTitle = item.type === "movie" || item.type === "show";
    const sonarrSeriesId = arr?.svc === "sonarr" ? arr.media.id : undefined;
    const {data: episodes = []} = useSonarrEpisodes(!wholeTitle ? sonarrSeriesId : undefined);
    const [choice, setChoice] = useState<ArrChoice>("unmonitor");
    const [unmonitorEpisodes, setUnmonitorEpisodes] = useState(true);
    const [confirmed, setConfirmed] = useState(false);
    const [busy, setBusy] = useState(false);
    const noun = NOUN[item.type] ?? "item";
    const arrName = arr ? ARR_NAME[arr.svc] : "";

    // The Sonarr episodes the deleted season or episode covers.
    const episodeIds = item.type === "season"
        ? episodes.filter(e => e.seasonNumber === item.index).map(e => e.id)
        : item.type === "episode"
            ? episodes.filter(e => e.seasonNumber === item.parentIndex && e.episodeNumber === item.index).map(e => e.id)
            : [];

    const followUp = async () => {
        if (!arr) return;
        if (wholeTitle) {
            if (choice === "unmonitor") {
                await (arr.svc === "sonarr"
                    ? arrApi.updateSeries({...(arr.media as SonarrSeries), monitored: false}, false)
                    : arrApi.updateMovie({...(arr.media as RadarrMovie), monitored: false}, false));
            } else if (choice === "remove") {
                await arrApi.deleteMedia(arr.svc, arr.media.id, {deleteFiles: false, addExclusion: true});
            }
        } else if (unmonitorEpisodes && episodeIds.length > 0) {
            await api.put("/sonarr/episode/monitor", {episodeIds, monitored: false});
        }
    };

    const run = async () => {
        setBusy(true);
        try {
            await plexApi.deleteItem(item.ratingKey);
        } catch (err) {
            toast.error(`Could not delete it: ${errorText(err)}`);
            setBusy(false);
            return;
        }
        let arrNote: string | undefined;
        try {
            await followUp();
            if (arr && wholeTitle && choice === "unmonitor") arrNote = `Unmonitored in ${arrName}.`;
            if (arr && wholeTitle && choice === "remove") arrNote = `Removed from ${arrName} and excluded from import lists.`;
            if (arr && !wholeTitle && unmonitorEpisodes && episodeIds.length) arrNote = `Unmonitored ${episodeIds.length} ${episodeIds.length === 1 ? "episode" : "episodes"} in Sonarr.`;
        } catch (err) {
            toast.warning(`Deleted, but ${arrName} wasn't updated: ${errorText(err)}`, {description: `${arrName} may download it again.`});
        }
        toast.success(`Deleted ${item.title}`, {description: arrNote});
        qc.invalidateQueries({queryKey: ["plex"]});
        qc.invalidateQueries({queryKey: ["sonarr"]});
        qc.invalidateQueries({queryKey: ["radarr"]});
        setBusy(false);
        onClose();
        onDeleted();
    };

    const blocked = preview && !preview.allowed;

    return (
        <Modal isOpen onClose={onClose} size="lg" backdrop="blur" scrollBehavior="inside" isDismissable={!busy}>
            <ModalContent>
                <ModalHeader className="flex flex-col gap-0.5 pr-12">
                    Delete {noun} from disk?
                    <span className="text-sm font-normal text-default-500 truncate">
                        {["episode", "season", "album", "track"].includes(item.type) ? `${item.grandparentTitle ?? item.parentTitle} · ` : ""}{item.title}
                    </span>
                </ModalHeader>
                <ModalBody className="gap-3">
                    {isLoading ? (
                        <div className="flex justify-center py-8"><Spinner/></div>
                    ) : isError ? (
                        <p className="text-sm text-danger">{errorText(error)}</p>
                    ) : blocked ? (
                        <div className="rounded-large bg-warning/10 p-3 text-sm flex gap-2">
                            <Icon icon="mdi:lock-outline" width="20" className="text-warning shrink-0"/>
                            <p>
                                Plex doesn't allow deleting media on this server. Turn on <strong>Allow media deletion</strong> in
                                the Plex server's Settings → Library, then try again.
                            </p>
                        </div>
                    ) : preview && (
                        <>
                            <p className="text-sm text-default-500">
                                Plex deletes {preview.fileCount === 1 ? "this file" : `these ${preview.fileCount} files`} ({formatFileSize(preview.totalSize)}) and
                                removes the {noun} from the library for everyone.
                            </p>
                            <ul className="rounded-large bg-content2 p-3 max-h-44 overflow-y-auto flex flex-col gap-1.5">
                                {preview.files.map(f => (
                                    <li key={f.path} className="flex gap-3 text-xs">
                                        <span className="font-mono break-all flex-1 min-w-0">{f.path}</span>
                                        <span className="text-default-500 tabular-nums shrink-0">{formatFileSize(f.size)}</span>
                                    </li>
                                ))}
                                {preview.fileCount > preview.files.length && (
                                    <li className="text-xs text-default-500">and {preview.fileCount - preview.files.length} more</li>
                                )}
                            </ul>

                            {arr && wholeTitle && (
                                <RadioGroup label={`So ${arrName} doesn't download it again`} size="sm" value={choice}
                                            onValueChange={(v) => setChoice(v as ArrChoice)}>
                                    <Radio value="unmonitor" description={`${arrName} keeps it but stops searching`}>Unmonitor in {arrName}</Radio>
                                    <Radio value="remove" description="Also blocks it from import lists">Remove from {arrName}</Radio>
                                    <Radio value="keep" description={`${arrName} may download it again`}>Leave {arrName} as it is</Radio>
                                </RadioGroup>
                            )}
                            {arr?.svc === "sonarr" && !wholeTitle && (
                                <Checkbox size="sm" isSelected={unmonitorEpisodes} onValueChange={setUnmonitorEpisodes}
                                          isDisabled={episodeIds.length === 0}>
                                    <span className="text-sm">
                                        Unmonitor {episodeIds.length === 1 ? "the episode" : `its ${episodeIds.length} episodes`} in Sonarr
                                    </span>
                                </Checkbox>
                            )}

                            <Checkbox color="danger" isSelected={confirmed} onValueChange={setConfirmed}>
                                <span className="text-sm">I understand the files are gone for good</span>
                            </Checkbox>
                        </>
                    )}
                </ModalBody>
                <ModalFooter>
                    <Button variant="light" onPress={onClose} isDisabled={busy}>Cancel</Button>
                    <Button color="danger" isDisabled={!preview?.allowed || !confirmed} isLoading={busy}
                            startContent={busy ? undefined : <Icon icon="mdi:trash-can-outline" width="18"/>}
                            onPress={run}>
                        Delete {preview?.totalSize ? formatFileSize(preview.totalSize) : noun}
                    </Button>
                </ModalFooter>
            </ModalContent>
        </Modal>
    );
}
