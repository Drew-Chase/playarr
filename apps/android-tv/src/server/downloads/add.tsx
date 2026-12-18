// Adding an NZB by its address and setting the downloader's speed limit, on
// the TV: the phone's AddSheet and LimitSheet
// (apps/mobile/src/server/downloader/Downloader.tsx). The address is long, so
// its field also offers "Edit on your phone" (the web's downloader page).
// Both need downloads.manage.
import {useEffect, useRef, useState} from "react";
import {useQuery} from "@tanstack/react-query";
import {type AddOptions, type LimitStatus, PRIORITIES, type SpeedLimit, type UsenetPriority, usenetApi} from "@playarr/core";
import {Button, SidePanel} from "@playarr/ui-native";
import {useUsenetAction} from "@playarr/app-native";
import {ChoicePanel, ChoiceRow, Group, Note, NumberDialog, TextRow, ToggleRow} from "../kit";

/** Add an NZB by its URL; the TV has no file to upload, the web takes those. Mount while open. */
export function AddPanel({onClose}: { onClose: () => void }) {
    const [url, setUrl] = useState("");
    const [name, setName] = useState("");
    const [category, setCategory] = useState("");
    const [priority, setPriority] = useState<UsenetPriority | "">("");
    const [password, setPassword] = useState("");
    const [paused, setPaused] = useState(false);
    const {data: categories} = useQuery({queryKey: ["usenet", "categories"], queryFn: usenetApi.categories, staleTime: 60_000});
    const add = useUsenetAction(() => {
        const opts: AddOptions = {
            name: name.trim() || undefined, category: category || undefined, priority: priority || undefined, password: password || undefined, paused,
        };
        return usenetApi.addUrl(url.trim(), opts);
    }, () => "Added to the queue");
    const ready = /^https?:\/\/\S+$/i.test(url.trim());
    return (
        <SidePanel isOpen onClose={onClose} title="Add NZB" actions={
            <>
                <Button variant="flat" onPress={onClose}>Cancel</Button>
                {/* No isLoading: it disables the button, which drops the focus on it if adding fails */}
                <Button color="primary" icon="mdi:plus" isDisabled={!ready}
                        onPress={() => !add.isPending && add.mutate(undefined, {onSuccess: onClose})}>Add</Button>
            </>
        }>
            <Group>
                <TextRow label="NZB URL" kind="url" value={url} onChange={setUrl} placeholder="https://…" empty="Type or paste it"
                         detail="Playarr downloads the NZB itself." what="the NZB's address" webPath="/server/downloader"/>
                <ChoiceRow label="Category" value={category} onChange={setCategory} panelTitle="Category"
                           options={[{value: "", label: "Default"}, ...(categories ?? []).map(c => ({value: c.name, label: c.name}))]}/>
                <ChoiceRow label="Priority" value={priority} onChange={setPriority}
                           options={[{value: "" as const, label: "From the category"}, ...PRIORITIES.map(p => ({value: p.key, label: p.label}))]}/>
                <TextRow label="Name" value={name} onChange={setName} empty="From the NZB"/>
                <TextRow label="Archive password" value={password} onChange={setPassword} secret empty="None" webPath={false}/>
                <ToggleRow label="Add paused" value={paused} onChange={setPaused}/>
            </Group>
            {!ready && url ? <Note tone="warning">The address starts with http:// or https://.</Note> : null}
        </SidePanel>
    );
}

type LimitChoice = "none" | "p75" | "p50" | "p25" | "p10" | "mbs" | "percent";

/** The speed limit: none, a share of the line, or a number typed. Mount while open. */
export function LimitPanel({limit, onClose}: { limit: LimitStatus; onClose: () => void }) {
    const [list, setList] = useState(true);
    const [typing, setTyping] = useState<SpeedLimit["unit"] | null>(null);
    // A custom limit opens the number dialog once the list has faded; until then this stays mounted
    const pending = useRef(false);
    useEffect(() => {
        if (!list && !typing && !pending.current) onClose();
    }, [list, typing, onClose]);
    const change = useUsenetAction((l: SpeedLimit) => usenetApi.setLimit(l));
    const apply = (l: SpeedLimit) => change.mutate(l);
    const current: LimitChoice = !limit.bytes ? "none"
        : limit.unit === "percent" && [75, 50, 25, 10].includes(limit.value) && limit.line_speed > 0 ? `p${limit.value}` as LimitChoice : limit.unit;
    const options: { value: LimitChoice; label: string; detail?: string }[] = [
        {value: "none", label: "No limit"},
        ...limit.line_speed > 0 ? [75, 50, 25, 10].map(p => ({value: `p${p}` as LimitChoice, label: `${p}% of the line`})) : [],
        {value: "mbs", label: "A speed in MB/s…", detail: limit.bytes && limit.unit === "mbs" ? `Now ${limit.value} MB/s` : undefined},
        {value: "percent", label: "A share of the line…", detail: limit.bytes && limit.unit === "percent" ? `Now ${limit.value}%` : undefined},
    ];
    if (typing) {
        return (
            <NumberDialog title={typing === "mbs" ? "Speed limit in MB/s" : "Share of the line in %"} unit={typing === "mbs" ? "MB/s" : "%"}
                          value={limit.bytes && limit.unit === typing ? limit.value : null} min={0} max={typing === "percent" ? 100 : 100_000}
                          detail={limit.next ? "The schedule can still change it." : "0 turns the limit off."}
                          onClose={() => setTyping(null)}
                          onDone={v => apply({value: Math.max(0, v ?? 0), unit: typing})}/>
        );
    }
    return (
        <ChoicePanel isOpen={list} title="Speed limit" value={current} options={options} onClose={() => setList(false)}
                     note={limit.next ? "The schedule can still change it." : undefined}
                     onPick={v => {
                         if (v === "none") apply({value: 0, unit: "mbs"});
                         else if (v === "mbs" || v === "percent") {
                             pending.current = true;
                             setTimeout(() => {
                                 pending.current = false;
                                 setTyping(v);
                             }, 220);
                         }
                         else apply({value: Number(v.slice(1)), unit: "percent"});
                     }}/>
    );
}
