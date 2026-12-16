import {Button, Input, Select, SelectItem, Switch} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import type {ReactNode} from "react";
import type {ScheduleAction, ScheduleEntry, UsenetSettings} from "../../lib/usenet.ts";
import {SettingControl, SettingsCard, SettingsList, SettingsSubheading} from "../settings/SettingsKit.tsx";
import SpeedLimitInput from "./SpeedLimitInput.tsx";

/** Monday first, as the server counts them. */
export const SERVER_DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function DayPicker({days, onChange}: { days: number[]; onChange: (d: number[]) => void }) {
    return (
        <div role="group" aria-label="Days" className="flex gap-1">
            {SERVER_DAYS.map((name, i) => {
                const on = days.length === 0 || days.includes(i + 1);
                return (
                    <button key={name} type="button" aria-label={name} aria-pressed={on}
                            className={`w-8 h-8 rounded-full text-xs font-semibold transition-colors ${on ? "bg-primary/20 text-primary" : "bg-white/5 text-default-500 hover:bg-white/10"}`}
                            onClick={() => {
                                const all = days.length ? days : [1, 2, 3, 4, 5, 6, 7];
                                const next = on ? all.filter(d => d !== i + 1) : [...all, i + 1].sort();
                                // No day at all would never happen; every day is stored as none.
                                if (next.length) onChange(next.length === 7 ? [] : next);
                            }}>
                        {name[0]}
                    </button>
                );
            })}
        </div>
    );
}

function EntryRow({entry, onChange, onRemove}: { entry: ScheduleEntry; onChange: (e: ScheduleEntry) => void; onRemove: () => void }) {
    return (
        <li className={`flex flex-wrap items-center gap-x-3 gap-y-2 py-3 ${entry.enabled ? "" : "opacity-60"}`}>
            <Switch size="sm" aria-label="Use this entry" isSelected={entry.enabled} onValueChange={enabled => onChange({...entry, enabled})}/>
            <Input size="sm" type="time" className="w-36" aria-label="Time" value={entry.time} onValueChange={time => onChange({...entry, time})}/>
            <DayPicker days={entry.days} onChange={days => onChange({...entry, days})}/>
            <Select size="sm" className="w-40" aria-label="What to do" selectedKeys={[entry.action]}
                    onSelectionChange={k => {
                        const action = Array.from(k)[0] as ScheduleAction | undefined;
                        if (action) onChange({...entry, action, limit: action === "limit" ? entry.limit ?? {value: 0, unit: "percent"} : null});
                    }}>
                <SelectItem key="limit">Limit speed to</SelectItem>
                <SelectItem key="pause">Pause</SelectItem>
                <SelectItem key="resume">Resume</SelectItem>
            </Select>
            {entry.action === "limit" && (
                <div className="w-72"><SpeedLimitInput label="Limit" value={entry.limit ?? {value: 0, unit: "percent"}} onChange={limit => onChange({...entry, limit})}/></div>
            )}
            <Button isIconOnly size="sm" variant="light" color="danger" className="ml-auto" aria-label={`Remove the entry at ${entry.time}`} onPress={onRemove}>
                <Icon icon="mdi:trash-can-outline" width="18"/>
            </Button>
        </li>
    );
}

/** The speed limit, and when it changes. */
export default function SpeedCard({draft, set, actions}: {
    draft: UsenetSettings; set: <K extends keyof UsenetSettings>(k: K, v: UsenetSettings[K]) => void; actions: ReactNode;
}) {
    const entries = draft.schedule;
    const needsLine = !draft.line_speed && [draft.speed_limit, ...entries.filter(e => e.action === "limit").map(e => e.limit)]
        .some(l => l?.unit === "percent" && l.value > 0 && l.value < 100);
    // "2026-12-15T21:40:03+01:00": the server's own hours, not this browser's
    const [, clock, zone] = /T(\d\d:\d\d).*?([+-]\d\d:\d\d|Z)$/.exec(draft.server_time) ?? [];
    return (
        <SettingsCard id="speed" title="Speed and schedule" actions={actions} description="Leave room for everything else on your connection">
            <SettingsList>
                <SettingControl field={{key: "line_speed", label: "Line speed", kind: "number", unit: "MB/s",
                    help: "What your connection can download, for limits in percent. 8 Mbit/s is 1 MB/s."}}
                                value={draft.line_speed} onChange={v => set("line_speed", Math.max(0, Number(v ?? 0)))}/>
                <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 md:gap-8 py-3.5">
                    <div className="min-w-0 max-w-2xl">
                        <p className="text-sm font-medium">Speed limit</p>
                        <p className="text-xs text-default-500 mt-0.5">For all servers together, until the schedule changes it.</p>
                    </div>
                    <div className="w-full md:w-96 shrink-0">
                        <SpeedLimitInput label="Speed limit" value={draft.speed_limit} onChange={l => set("speed_limit", l)}/>
                    </div>
                </div>
            </SettingsList>
            {needsLine && <p className="text-xs text-warning">Limits in percent do nothing until you enter your line speed.</p>}
            <SettingsSubheading>Schedule</SettingsSubheading>
            <div>
                <p className="text-xs text-default-500">
                    Each entry holds until the next one. {clock && `Times are the server's, where it is now ${clock} (UTC${zone === "Z" ? "" : zone}).`}
                </p>
                <ul className="divide-y divide-white/[0.06]">
                    {entries.map((e, i) => (
                        <EntryRow key={i} entry={e} onChange={next => set("schedule", entries.map((x, j) => (j === i ? next : x)))}
                                  onRemove={() => set("schedule", entries.filter((_, j) => j !== i))}/>
                    ))}
                </ul>
                <Button size="sm" variant="flat" className="mt-2" startContent={<Icon icon="mdi:plus" width="16"/>}
                        onPress={() => set("schedule", [...entries, {enabled: true, days: [], time: "08:00", action: "limit", limit: {value: draft.line_speed ? 50 : 5, unit: draft.line_speed ? "percent" : "mbs"}}])}>
                    Add entry
                </Button>
            </div>
        </SettingsCard>
    );
}
