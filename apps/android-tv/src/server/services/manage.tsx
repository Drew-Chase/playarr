// A library's Manage panel on the TV, the phone's ManageSheet
// (apps/mobile/src/library/manage.tsx, libraries.manage): scan for files,
// refresh all metadata, analyze, empty the trash and optimize the whole
// library, with what Plex is doing to it now; and, for people who may edit
// libraries, the library's own settings in Settings › Libraries.
import {useState} from "react";
import {Text, View} from "react-native";
import {useRouter} from "expo-router";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {DEVICES, optimizeApi, plexApi, type PlexLibrary, type Preset, QUALITIES} from "@playarr/core";
import {Button, Dialog, SidePanel, toast} from "@playarr/ui-native";
import {errorText, useCan, useLibraryActivity} from "@playarr/app-native";
import {textStyle} from "../../Page";
import {ChoiceRow, type ChoiceOption, NumberRow, Row, ToggleRow} from "../kit";

const PRESETS: ChoiceOption<Preset>[] = [
    {value: "mobile", label: "Mobile", detail: "Small files for phones and slow connections"},
    {value: "tv", label: "TV", detail: "1080p files most TVs play as they are"},
    {value: "original", label: "Original quality", detail: "The quality of the original in a format that plays anywhere"},
    {value: "custom", label: "Custom", detail: "Choose the device and the quality"},
];

/** Optimize a whole library: the phone's OptimizeBody, in its own panel. */
function OptimizePanel({library, onClose}: { library: PlexLibrary; onClose: () => void }) {
    const qc = useQueryClient();
    const [preset, setPreset] = useState<Preset>("mobile");
    const [device, setDevice] = useState(DEVICES[0]);
    const [bitrate, setBitrate] = useState("8000");
    const [folder, setFolder] = useState("beside");
    const [unwatched, setUnwatched] = useState(false);
    const [limit, setLimit] = useState<number | null>(null);
    const {data: folders = []} = useQuery({queryKey: ["optimize", "folders", library.key], queryFn: () => optimizeApi.folders(library.key)});
    const create = useMutation({
        mutationFn: () => optimizeApi.create({
            library: library.key, preset,
            ...(preset === "custom" ? {device, bitrate: bitrate === "original" ? null : Number(bitrate)} : {}),
            folder: folder === "beside" ? null : Number(folder),
            unwatched, limit,
        }),
        onSuccess: () => {
            void qc.invalidateQueries({queryKey: ["optimize"]});
            toast.success(`Plex will optimize ${library.title}`);
            onClose();
        },
        onError: e => toast.error(errorText(e)),
    });
    return (
        <SidePanel isOpen onClose={onClose} title={`Optimize ${library.title}`}
                   actions={<Button color="primary" icon="mdi:movie-cog-outline" isLoading={create.isPending} onPress={() => create.mutate()}>Optimize</Button>}>
            <Text className="text-default-500 px-1" style={textStyle("meta")}>
                Plex converts the videos once, in the background, so they play without converting later. The originals stay as they are.
            </Text>
            <ChoiceRow label="Version" value={preset} options={PRESETS} onChange={setPreset}/>
            {preset === "custom" ? (
                <>
                    <ChoiceRow label="Device" value={device} options={DEVICES.map(d => ({value: d, label: d}))} onChange={setDevice}/>
                    <ChoiceRow label="Quality" value={bitrate}
                               options={[{value: "original", label: "Original"}, ...QUALITIES.map(([k, name]) => ({value: String(k), label: name}))]}
                               onChange={setBitrate}/>
                </>
            ) : null}
            <ChoiceRow label="Save the files" value={folder}
                       options={[{value: "beside", label: "Beside the originals"}, ...folders.map(f => ({value: String(f.id), label: `In ${f.path}`}))]}
                       onChange={setFolder}/>
            <NumberRow label="At most" value={limit} optional min={1} empty="All of them" unit="videos" onChange={setLimit}/>
            <ToggleRow label="Only unwatched ones" value={unwatched} onChange={setUnwatched}/>
        </SidePanel>
    );
}

type Ask = { title: string; message: string; label: string; danger?: boolean; go: () => void };

/** The Manage panel of a library; open while mounted. */
export function ManagePanel({library, onClose}: { library: PlexLibrary; onClose: () => void }) {
    const router = useRouter();
    const can = useCan();
    const qc = useQueryClient();
    const [optimizing, setOptimizing] = useState(false);
    const [ask, setAsk] = useState<Ask | null>(null);
    const running = useLibraryActivity(library.key, true);
    const video = library.type === "movie" || library.type === "show";
    const started = (text: string) => {
        toast.success(text);
        void qc.invalidateQueries({queryKey: ["plex", "activities"]});
    };
    const refresh = useMutation({
        mutationFn: (force: boolean) => plexApi.refreshLibrary(library.key, force),
        onSuccess: (_, force) => started(force ? `Refreshing all metadata in ${library.title}` : `Scanning ${library.title} for new files`),
        onError: e => toast.error(`Could not start it: ${errorText(e)}`),
    });
    const analyze = useMutation({
        mutationFn: () => plexApi.analyzeLibrary(library.key),
        onSuccess: () => started(`Analyzing ${library.title}`),
        onError: e => toast.error(`Could not start it: ${errorText(e)}`),
    });
    const emptyTrash = useMutation({
        mutationFn: () => plexApi.emptyTrash(library.key),
        onSuccess: () => started(`Emptying the trash in ${library.title}`),
        onError: e => toast.error(`Could not empty the trash: ${errorText(e)}`),
    });
    // After this panel has faded: its window still holds the keys while it goes
    const later = (fn: () => void) => setTimeout(fn, 200);

    if (optimizing) return <OptimizePanel library={library} onClose={onClose}/>;
    return (
        <>
            <SidePanel isOpen onClose={onClose} title={`Manage ${library.title}`}>
                {running ? (
                    <View className="gap-1 p-3 rounded-large bg-content2 border border-divider">
                        <Text className="text-foreground" style={textStyle("body")} numberOfLines={1}>{running.title}</Text>
                        <Text className="text-default-500" style={textStyle("meta")}>{running.progress >= 0 ? `${running.progress}% done` : "Working…"}</Text>
                    </View>
                ) : null}
                <Row label="Scan library files" icon="mdi:folder-search-outline" detail="Find new and removed files" chevron={false}
                     hasTVPreferredFocus onPress={() => !refresh.isPending && refresh.mutate(false)}/>
                <Row label="Refresh all metadata" icon="mdi:database-refresh-outline" detail="Replace details that aren't locked; slow on big libraries"
                     chevron={false} onPress={() => setAsk({
                         title: `Refresh all metadata in ${library.title}?`, label: "Refresh",
                         message: "Plex fetches details and artwork again for every title. Details that aren't locked are replaced, and big libraries take a long time.",
                         go: () => refresh.mutate(true),
                     })}/>
                <Row label="Analyze library" icon="mdi:chart-timeline-variant" detail="Read every file's streams and bitrate" chevron={false}
                     onPress={() => !analyze.isPending && analyze.mutate()}/>
                <Row label="Empty trash" icon="mdi:trash-can-outline" detail="Remove items whose files are gone" chevron={false}
                     onPress={() => setAsk({
                         title: `Empty the trash in ${library.title}?`, label: "Empty trash", danger: true,
                         message: "Titles whose files are gone are removed from Plex. This can't be undone.",
                         go: () => emptyTrash.mutate(),
                     })}/>
                <Row label="Optimize library…" icon="mdi:movie-cog-outline" detail="Have Plex convert its videos ahead of time"
                     disabled={!video} onPress={() => setOptimizing(true)}/>
                {can("libraries.edit") ? (
                    <Row label="Library settings" icon="mdi:cog-outline" detail="Name, folders, agent and Plex's options, in Settings › Libraries"
                         onPress={() => {
                             onClose();
                             later(() => router.push({pathname: "/server", params: {section: "libraries", library: library.key}}));
                         }}/>
                ) : null}
            </SidePanel>
            <Dialog isOpen={!!ask} onClose={() => setAsk(null)} title={ask?.title ?? ""} message={ask?.message}
                    actions={ask ? [
                        {label: "Cancel", onPress: () => setAsk(null), focusFirst: true},
                        {label: ask.label, primary: true, danger: ask.danger, onPress: () => {
                            setAsk(null);
                            ask.go();
                        }},
                    ] : []}/>
        </>
    );
}
