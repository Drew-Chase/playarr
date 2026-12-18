// A library's Manage menu, the phone's version of the web's LibraryManageMenu
// (libraries.manage): scan for files, refresh all metadata, analyze, empty the
// trash and optimize the whole library, with what Plex is doing to it now.
import {type ReactNode, useState} from "react";
import {ActivityIndicator, Alert, Pressable, ScrollView, Switch, Text, useWindowDimensions, View} from "react-native";
import {useRouter} from "expo-router";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {DEVICES, optimizeApi, type PlexActivity, plexApi, type PlexLibrary, type Preset, QUALITIES} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, Input, Sheet, toast} from "@playarr/ui-native";
import {Bar} from "../server/ui";

const message = (e: unknown) => e instanceof Error ? e.message : String(e);

/** What Plex is doing in the background; quick while it works, slow while idle. Same key as the web. */
export function usePlexActivities(enabled = true) {
    return useQuery<PlexActivity[]>({
        queryKey: ["plex", "activities"],
        queryFn: plexApi.activities,
        refetchInterval: q => (q.state.data?.length ? 2000 : 10_000),
        enabled,
        retry: false,
    });
}

/** Plex's work on this library, if any. */
export function useLibraryActivity(sectionKey: string, enabled: boolean) {
    const {data} = usePlexActivities(enabled);
    return data?.find(a => a.library_key === sectionKey);
}

function Row({icon, title, detail, right, onPress, disabled}: {
    icon: string; title: string; detail?: string; right?: ReactNode; onPress: () => void; disabled?: boolean;
}) {
    return (
        <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{disabled}}
                   className="flex-row items-center gap-3 py-3 px-1 rounded-medium active:bg-content2" style={{opacity: disabled ? 0.4 : 1}}>
            <Icon icon={icon} size={22} color={colors.default[500]}/>
            <View className="flex-1">
                <Text className="text-foreground text-base">{title}</Text>
                {detail ? <Text className="text-default-500 text-xs">{detail}</Text> : null}
            </View>
            {right}
        </Pressable>
    );
}

const PRESETS: { key: Preset; title: string; detail: string }[] = [
    {key: "mobile", title: "Mobile", detail: "Small files for phones and slow connections"},
    {key: "tv", title: "TV", detail: "1080p files most TVs play as they are"},
    {key: "original", title: "Original quality", detail: "The quality of the original in a format that plays anywhere"},
    {key: "custom", title: "Custom", detail: "Choose the device and the quality"},
];

function Radio({on, title, detail, onPress}: { on: boolean; title: string; detail?: string; onPress: () => void }) {
    return (
        <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{checked: on}} className="flex-row items-center gap-3 py-2.5 px-1">
            <Icon icon={on ? "mdi:radiobox-marked" : "mdi:radiobox-blank"} size={22} color={on ? colors.primary.DEFAULT : colors.default[400]}/>
            <View className="flex-1">
                <Text className="text-foreground text-base">{title}</Text>
                {detail ? <Text className="text-default-500 text-xs">{detail}</Text> : null}
            </View>
        </Pressable>
    );
}

const Group = ({title}: { title: string }) => <Text className="text-default-500 text-xs font-semibold uppercase pt-3 px-1">{title}</Text>;

/** Optimize a whole library: the web's OptimizeModal with a library source. */
function OptimizeBody({library, onDone}: { library: PlexLibrary; onDone: () => void }) {
    const router = useRouter();
    const qc = useQueryClient();
    const [preset, setPreset] = useState<Preset>("mobile");
    const [device, setDevice] = useState(DEVICES[0]);
    const [bitrate, setBitrate] = useState("8000");
    const [folder, setFolder] = useState("beside");
    const [unwatched, setUnwatched] = useState(false);
    const [limit, setLimit] = useState("");
    const {data: folders = []} = useQuery({queryKey: ["optimize", "folders", library.key], queryFn: () => optimizeApi.folders(library.key)});
    const most = Number(limit);
    const badLimit = limit !== "" && (!Number.isInteger(most) || most < 1);
    const create = useMutation({
        mutationFn: () => optimizeApi.create({
            library: library.key, preset,
            ...(preset === "custom" ? {device, bitrate: bitrate === "original" ? null : Number(bitrate)} : {}),
            folder: folder === "beside" ? null : Number(folder),
            unwatched, limit: limit ? most : null,
        }),
        onSuccess: () => {
            void qc.invalidateQueries({queryKey: ["optimize"]});
            toast.success(`Plex will optimize ${library.title}`);
            onDone();
            router.push({pathname: "/status/[section]", params: {section: "optimized"}});
        },
        onError: e => toast.error(message(e)),
    });
    return (
        <>
            <Text className="text-default-500 text-sm px-1">
                Plex converts the videos once, in the background, so they play without converting later. The originals stay as they are.
            </Text>
            <Group title="Version"/>
            {PRESETS.map(p => <Radio key={p.key} on={p.key === preset} title={p.title} detail={p.detail} onPress={() => setPreset(p.key)}/>)}
            {preset === "custom" ? (
                <>
                    <Group title="Device"/>
                    {DEVICES.map(d => <Radio key={d} on={d === device} title={d} onPress={() => setDevice(d)}/>)}
                    <Group title="Quality"/>
                    {[["original", "Original"] as const, ...QUALITIES.map(([k, name]) => [String(k), name] as const)].map(([k, name]) => (
                        <Radio key={k} on={k === bitrate} title={name} onPress={() => setBitrate(k)}/>
                    ))}
                </>
            ) : null}
            <Group title="Save the files"/>
            {[["beside", "Beside the originals"], ...folders.map(f => [String(f.id), `In ${f.path}`])].map(([k, name]) => (
                <Radio key={k} on={k === folder} title={name} onPress={() => setFolder(k)}/>
            ))}
            <Group title="Which videos"/>
            <View className="px-1 gap-3 pt-1">
                <Input label="At most" placeholder="All of them" keyboardType="number-pad" value={limit} onChangeText={setLimit}
                       error={badLimit ? "A whole number, 1 or more" : undefined}/>
                <View className="flex-row items-center justify-between">
                    <Text className="text-foreground text-base">Only unwatched ones</Text>
                    <Switch value={unwatched} onValueChange={setUnwatched} trackColor={{true: colors.primary.DEFAULT}}/>
                </View>
                <Button color="primary" isLoading={create.isPending} isDisabled={badLimit} onPress={() => create.mutate()}>Optimize</Button>
            </View>
        </>
    );
}

export function ManageSheet({library, onClose}: { library: PlexLibrary; onClose: () => void }) {
    const {height} = useWindowDimensions();
    const qc = useQueryClient();
    const [optimizing, setOptimizing] = useState(false);
    const running = useLibraryActivity(library.key, true);
    const video = library.type === "movie" || library.type === "show";
    const started = (text: string) => {
        toast.success(text);
        void qc.invalidateQueries({queryKey: ["plex", "activities"]});
    };
    const refresh = useMutation({
        mutationFn: (force: boolean) => plexApi.refreshLibrary(library.key, force),
        onSuccess: (_, force) => started(force ? `Refreshing all metadata in ${library.title}` : `Scanning ${library.title} for new files`),
        onError: e => toast.error(`Could not start it: ${message(e)}`),
    });
    const analyze = useMutation({
        mutationFn: () => plexApi.analyzeLibrary(library.key),
        onSuccess: () => started(`Analyzing ${library.title}`),
        onError: e => toast.error(`Could not start it: ${message(e)}`),
    });
    const emptyTrash = useMutation({
        mutationFn: () => plexApi.emptyTrash(library.key),
        onSuccess: () => started(`Emptying the trash in ${library.title}`),
        onError: e => toast.error(`Could not empty the trash: ${message(e)}`),
    });
    const busy = (pending: boolean) => pending ? <ActivityIndicator size="small" color={colors.primary.DEFAULT}/> : null;

    return (
        <Sheet isOpen onClose={onClose} title={optimizing ? `Optimize ${library.title}` : `Manage ${library.title}`}>
            <ScrollView style={{maxHeight: height * 0.66}} keyboardShouldPersistTaps="handled" contentContainerClassName="gap-0.5">
                {optimizing ? <OptimizeBody library={library} onDone={onClose}/> : (
                    <>
                        {running ? (
                            <View className="gap-2 p-3 mb-2 rounded-large bg-content2/60 border border-divider">
                                <View className="flex-row justify-between gap-2">
                                    <Text className="text-foreground text-sm flex-1" numberOfLines={1}>{running.title}</Text>
                                    <Text className="text-default-500 text-sm">{running.progress >= 0 ? `${running.progress}%` : "Working…"}</Text>
                                </View>
                                {running.progress >= 0 ? <Bar value={running.progress}/> : null}
                            </View>
                        ) : null}
                        <Row icon="mdi:folder-search-outline" title="Scan library files" detail="Find new and removed files"
                             right={busy(refresh.isPending && refresh.variables === false)} onPress={() => refresh.mutate(false)}/>
                        <Row icon="mdi:database-refresh-outline" title="Refresh all metadata" detail="Replace details that aren't locked; slow on big libraries"
                             right={busy(refresh.isPending && refresh.variables === true)}
                             onPress={() => Alert.alert(`Refresh all metadata in ${library.title}?`,
                                 "Plex fetches details and artwork again for every title. Details that aren't locked are replaced, and big libraries take a long time.", [
                                     {text: "Cancel", style: "cancel"},
                                     {text: "Refresh", onPress: () => refresh.mutate(true)},
                                 ])}/>
                        <Row icon="mdi:chart-timeline-variant" title="Analyze library" detail="Read every file's streams and bitrate"
                             right={busy(analyze.isPending)} onPress={() => analyze.mutate()}/>
                        <Row icon="mdi:trash-can-outline" title="Empty trash" detail="Remove items whose files are gone"
                             right={busy(emptyTrash.isPending)}
                             onPress={() => Alert.alert(`Empty the trash in ${library.title}?`,
                                 "Titles whose files are gone are removed from Plex. This can't be undone.", [
                                     {text: "Cancel", style: "cancel"},
                                     {text: "Empty trash", style: "destructive", onPress: () => emptyTrash.mutate()},
                                 ])}/>
                        <Row icon="mdi:movie-cog-outline" title="Optimize library…" detail="Have Plex convert its videos ahead of time"
                             disabled={!video} onPress={() => setOptimizing(true)}/>
                    </>
                )}
            </ScrollView>
        </Sheet>
    );
}
