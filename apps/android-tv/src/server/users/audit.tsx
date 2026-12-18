// The audit log on the TV, the phone's AuditSection (the web's Audit tab):
// what people did with their permissions, newest first, a page at a time.
// The TV adds filters by person and by action (over the entries loaded so
// far: the server's log has no filters) and OK shows an entry in full.
// Needs users.manage.
import {useMemo, useState} from "react";
import type {AuditEntry} from "@playarr/core";
import {useAuditLog} from "@playarr/app-native";
import {ChoiceRow, DetailsPanel, Empty, Failed, Group, Loading, Note, SectionPage} from "../kit";
import {Line, MoreRow, nearEnd} from "../arr/ui";

const ALL = "";

const when = (at: number) => new Date(at).toLocaleString(undefined, {month: "short", day: "numeric", hour: "numeric", minute: "2-digit"});
const whenLong = (at: number) => new Date(at).toLocaleString(undefined, {year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit"});
/** The detail as the phone shows it: left out when it is a permission key (it has a dot). */
const shortDetail = (e: AuditEntry) => (e.detail && !e.detail.includes(".") ? e.detail : null);

export default function Audit() {
    const log = useAuditLog();
    const [person, setPerson] = useState(ALL);
    const [action, setAction] = useState(ALL);
    const [opened, setOpened] = useState<AuditEntry | null>(null);
    const records = useMemo(() => log.data?.pages.flatMap(p => p.records) ?? [], [log.data]);
    const total = log.data?.pages[0]?.total ?? 0;
    const people = useMemo(() => [...new Set(records.map(e => e.userTitle))].sort((a, b) => a.localeCompare(b)), [records]);
    const actions = useMemo(() => [...new Set(records.map(e => e.action))].sort((a, b) => a.localeCompare(b)), [records]);
    const shown = records.filter(e => (person === ALL || e.userTitle === person) && (action === ALL || e.action === action));
    const filtered = person !== ALL || action !== ALL;

    if (log.isLoading) return <SectionPage><Loading/></SectionPage>;
    if (log.isError && !log.data) return <SectionPage><Failed title="Couldn't load the audit log" error={log.error} onRetry={() => void log.refetch()}/></SectionPage>;
    if (!records.length) {
        return <SectionPage><Empty icon="mdi:clipboard-text-clock-outline" title="Nothing yet" text="Changes people make with their permissions show up here."/></SectionPage>;
    }
    return (
        <SectionPage>
            <Group title="Filter">
                <ChoiceRow label="Person" value={person} onChange={setPerson} panelTitle="Whose changes"
                           options={[{value: ALL, label: "Everyone"}, ...people.map(p => ({value: p, label: p}))]}/>
                <ChoiceRow label="Action" value={action} onChange={setAction} panelTitle="Which changes"
                           options={[{value: ALL, label: "Every action"}, ...actions.map(a => ({value: a, label: a}))]}/>
            </Group>
            {filtered && log.hasNextPage ? <Note>Filters look at the entries loaded so far. Show more loads older ones.</Note> : null}
            <Group title={filtered ? `${shown.length} of ${records.length} loaded` : `${total.toLocaleString()} entries`}>
                {shown.length ? shown.map((e, i) => (
                    <Line key={e.id} title={e.action} subtitle={[e.target, shortDetail(e) ? `(${shortDetail(e)})` : null].filter(Boolean).join(" ")}
                          meta={[e.userTitle, when(e.at)]} icon="mdi:clipboard-text-clock-outline"
                          onFocus={() => nearEnd(i, shown.length, log)} onPress={() => setOpened(e)}/>
                )) : <Empty icon="mdi:filter-off-outline" title="Nothing matches" text="Try another person or action, or load older entries."/>}
                <MoreRow q={log} left={total - records.length}/>
            </Group>
            <DetailsPanel isOpen={!!opened} onClose={() => setOpened(null)} title={opened?.action ?? ""}
                          facts={opened ? [
                              {label: "Who", value: opened.userTitle},
                              {label: "When", value: whenLong(opened.at)},
                              ...opened.target ? [{label: "What", value: opened.target}] : [],
                              ...opened.detail ? [{label: "Detail", value: opened.detail}] : [],
                          ] : []}/>
        </SectionPage>
    );
}
