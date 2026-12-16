import {Checkbox, Select, SelectItem} from "@heroui/react";
import {useRadarrProfiles, useRadarrRootFolders, useSonarrProfiles, useSonarrRootFolders} from "../../hooks/useDiscover.ts";
import type {RequestOptions} from "../../lib/requests.ts";
import {formatFileSize} from "../../lib/utils.ts";

type Choice = { key: string; label: string; hint?: string };

const MONITOR: Record<"movie" | "tv", Choice[]> = {
    movie: [
        {key: "movieOnly", label: "Movie only"},
        {key: "movieAndCollection", label: "Movie and collection"},
        {key: "none", label: "None"},
    ],
    tv: [
        {key: "all", label: "All episodes"},
        {key: "future", label: "Future episodes"},
        {key: "missing", label: "Missing episodes"},
        {key: "existing", label: "Existing episodes"},
        {key: "firstSeason", label: "First season"},
        {key: "lastSeason", label: "Last season"},
        {key: "none", label: "None"},
    ],
};

/** What someone asking for a show may choose. */
const WANTED: Choice[] = [
    {key: "all", label: "Every season"},
    {key: "firstSeason", label: "The first season"},
    {key: "lastSeason", label: "The latest season"},
    {key: "future", label: "Only new episodes"},
];

const AVAILABILITY: Choice[] = [
    {key: "released", label: "Released"}, {key: "announced", label: "Announced"}, {key: "inCinemas", label: "In cinemas"},
];

const SERIES_TYPES: Choice[] = [
    {key: "standard", label: "Standard", hint: "Season and episode numbers (S01E05)"},
    {key: "daily", label: "Daily", hint: "Date-based (2025-01-15)"},
    {key: "anime", label: "Anime", hint: "Absolute episode numbers"},
];

function Pick({label, choices, value, onChange}: { label: string; choices: Choice[]; value?: string; onChange: (value: string) => void }) {
    return (
        <Select label={label} size="sm" disallowEmptySelection selectedKeys={value ? [value] : []}
                onSelectionChange={keys => {
                    const next = Array.from(keys)[0];
                    if (next !== undefined) onChange(String(next));
                }}>
            {choices.map(c => (
                <SelectItem key={c.key} textValue={c.label}>
                    <div className="flex justify-between items-center gap-3">
                        <span>{c.label}</span>
                        {c.hint && <span className="text-xs text-default-400">{c.hint}</span>}
                    </div>
                </SelectItem>
            ))}
        </Select>
    );
}

export function optionLabel(mediaType: "movie" | "tv", monitor?: string): string | undefined {
    return (mediaType === "tv" ? WANTED : []).concat(MONITOR[mediaType]).find(c => c.key === monitor)?.label;
}

/**
 * How a title is added to Radarr or Sonarr. With `simple`, only what matters
 * to someone asking for it: quality and folder are for whoever approves.
 */
export default function RequestOptionsForm({mediaType, options, onChange, simple}: {
    mediaType: "movie" | "tv";
    options: RequestOptions;
    onChange: (options: RequestOptions) => void;
    simple?: boolean;
}) {
    const set = (patch: RequestOptions) => onChange({...options, ...patch});
    if (simple) {
        if (mediaType === "movie") return null;
        return <Pick label="What would you like?" choices={WANTED} value={options.monitor ?? "all"} onChange={monitor => set({monitor})}/>;
    }
    return mediaType === "movie" ? <MovieForm options={options} set={set}/> : <ShowForm options={options} set={set}/>;
}

type FormProps = { options: RequestOptions; set: (patch: RequestOptions) => void };

function Target({options, set, profiles, folders}: FormProps & {
    profiles?: { id: number; name: string }[];
    folders?: { path: string; freeSpace: number }[];
}) {
    return (
        <>
            <Pick label="Quality profile" value={options.qualityProfileId !== undefined ? String(options.qualityProfileId) : profiles?.[0] && String(profiles[0].id)}
                  choices={(profiles ?? []).map(p => ({key: String(p.id), label: p.name}))} onChange={id => set({qualityProfileId: Number(id)})}/>
            <Pick label="Root folder" value={options.rootFolderPath ?? folders?.[0]?.path}
                  choices={(folders ?? []).map(f => ({key: f.path, label: f.path, hint: `${formatFileSize(f.freeSpace)} free`}))} onChange={rootFolderPath => set({rootFolderPath})}/>
        </>
    );
}

function MovieForm({options, set}: FormProps) {
    const {data: profiles} = useRadarrProfiles();
    const {data: folders} = useRadarrRootFolders();
    return (
        <div className="flex flex-col gap-4">
            <Target options={options} set={set} profiles={profiles} folders={folders}/>
            <Pick label="Monitor" choices={MONITOR.movie} value={options.monitor ?? "movieOnly"} onChange={monitor => set({monitor})}/>
            <Pick label="Minimum availability" choices={AVAILABILITY} value={options.minimumAvailability ?? "released"} onChange={minimumAvailability => set({minimumAvailability})}/>
            <Checkbox size="sm" isSelected={options.search ?? true} onValueChange={search => set({search})}>Search for the movie right away</Checkbox>
        </div>
    );
}

function ShowForm({options, set}: FormProps) {
    const {data: profiles} = useSonarrProfiles();
    const {data: folders} = useSonarrRootFolders();
    return (
        <div className="flex flex-col gap-4">
            <Target options={options} set={set} profiles={profiles} folders={folders}/>
            <Pick label="Monitor" choices={MONITOR.tv} value={options.monitor ?? "all"} onChange={monitor => set({monitor})}/>
            <Pick label="Series type" choices={SERIES_TYPES} value={options.seriesType ?? "standard"} onChange={seriesType => set({seriesType})}/>
            <div className="flex flex-col gap-1">
                <Checkbox size="sm" isSelected={options.seasonFolder ?? true} onValueChange={seasonFolder => set({seasonFolder})}>Use season folders</Checkbox>
                <Checkbox size="sm" isSelected={options.search ?? true} onValueChange={search => set({search})}>Search for missing episodes right away</Checkbox>
                <Checkbox size="sm" isSelected={options.searchCutoff ?? false} onValueChange={searchCutoff => set({searchCutoff})}>Search for better versions of existing episodes</Checkbox>
            </div>
        </div>
    );
}
