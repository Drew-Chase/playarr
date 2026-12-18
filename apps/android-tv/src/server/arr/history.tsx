// History and Blocklist on the TV, the phone's (the web's ArrHistory and
// ArrBlocklist): what each arr grabbed, imported, deleted or failed, filtered
// by kind of event, and the releases it won't grab again. OK on a line shows
// all of it. People with arr.manage can mark a grab as failed, and take
// releases off the blocklist (one, or many in Select mode), after a confirm.
// Seeing needs activity.view.
import {type ReactNode, useEffect, useState} from "react";
import {ARR_NAME, type ArrBlocklistItem, type ArrHistoryRecord, type ArrService, type HistoryFilter} from "@playarr/core";
import {Button} from "@playarr/ui-native";
import {
    arrWhen, describeArrRecord, HISTORY_FILTERS, historyDetail, historyEvent, loaded, useArrBlocklist, useArrHistory, useCan, useMarkFailed, useUnblock,
} from "@playarr/app-native";
import {ChoiceRow, DetailsPanel, Empty, Failed, Group, Loading, Note, SectionPage, useConfirm} from "../kit";
import {Line, MoreRow, nearEnd, SelectBar, SelectButton, useArrSource, useSelect, useSwitched} from "./ui";

/* History ───────────────────────────────────────────────────────────────── */

function HistoryFor({svc, strip}: { svc: ArrService; strip: ReactNode }) {
    const canManage = useCan()("arr.manage");
    const [filter, setFilter] = useState<HistoryFilter>("all");
    const [opened, setOpened] = useState<ArrHistoryRecord | null>(null);
    useEffect(() => setOpened(null), [svc]);
    const q = useArrHistory(svc, filter);
    const markFailed = useMarkFailed(svc);
    const confirm = useConfirm();
    const records = loaded(q.data?.pages);
    const total = q.data?.pages[0]?.totalRecords ?? 0;
    const filterName = HISTORY_FILTERS.find(f => f.key === filter)?.title ?? "";

    const fail = (r: ArrHistoryRecord, title: string) => confirm.ask({
        title: "Mark as failed?",
        message: `${ARR_NAME[svc]} blocklists ${r.sourceTitle}, so it is never grabbed again, and searches for another release of ${title}.`,
        confirmLabel: "Mark as failed",
        onConfirm: () => markFailed.mutate({id: r.id, title}),
    });
    const open = opened ? describeArrRecord(svc, opened) : null;

    return (
        <SectionPage>
            {strip}
            <Group>
                <ChoiceRow label="Show" value={filter} onChange={setFilter} panelTitle="Events to show"
                           options={HISTORY_FILTERS.map(f => ({value: f.key, label: f.title}))}/>
            </Group>
            {q.isLoading ? <Loading/> : q.isError ? (
                <Failed title={`Could not load ${ARR_NAME[svc]} history`} error={q.error} onRetry={() => void q.refetch()}/>
            ) : !records.length ? (
                <Empty icon="mdi:history" title={`No ${filter === "all" ? "" : `${filterName.toLowerCase()} `}events yet`}/>
            ) : (
                <Group title={`${total.toLocaleString()} events`}>
                    {records.map((r, i) => {
                        const ev = historyEvent(r.eventType);
                        const {title, sub, poster} = describeArrRecord(svc, r);
                        return (
                            <Line key={r.id} title={sub ? `${title} · ${sub}` : title} subtitle={r.sourceTitle} thumb={{uri: poster}}
                                  meta={[historyDetail(r), arrWhen(r.date)]}
                                  chips={[{label: ev.label, tone: ev.color}, r.quality?.quality?.name ? {label: r.quality.quality.name} : null]}
                                  onFocus={() => nearEnd(i, records.length, q)} onPress={() => setOpened(r)}/>
                        );
                    })}
                    <MoreRow q={q} left={total - records.length}/>
                </Group>
            )}
            <DetailsPanel isOpen={!!opened} onClose={() => setOpened(null)} title={open?.title ?? ""}
                          facts={opened && open ? [
                              {label: "Event", value: historyEvent(opened.eventType).label},
                              ...open.sub ? [{label: "Episode", value: open.sub}] : [],
                              {label: "Release", value: opened.sourceTitle},
                              ...opened.quality?.quality?.name ? [{label: "Quality", value: opened.quality.quality.name}] : [],
                              ...historyDetail(opened) ? [{label: "Detail", value: historyDetail(opened)!}] : [],
                              {label: "When", value: arrWhen(opened.date)},
                          ] : []}
                          actions={opened && canManage && opened.eventType === "grabbed" ? [{
                              label: "Mark as failed", icon: "mdi:close-octagon-outline", danger: true,
                              detail: "Blocklist this release and search for another",
                              onPress: () => {
                                  const r = opened;
                                  setOpened(null);
                                  setTimeout(() => fail(r, describeArrRecord(svc, r).title), 200);
                              },
                          }] : []}/>
            {confirm.dialog}
        </SectionPage>
    );
}

export function History() {
    const {source, strip, gate} = useArrSource();
    if (gate || !source || source === "all") return <SectionPage>{gate}</SectionPage>;
    return <HistoryFor svc={source} strip={strip}/>;
}

/* Blocklist ─────────────────────────────────────────────────────────────── */

function BlocklistFor({svc, strip}: { svc: ArrService; strip: ReactNode }) {
    const canManage = useCan()("arr.manage");
    const q = useArrBlocklist(svc);
    const unblock = useUnblock(svc);
    const select = useSelect();
    const confirm = useConfirm();
    const [opened, setOpened] = useState<ArrBlocklistItem | null>(null);
    // When nothing ticked is left the bar (with focus on its Remove) goes: Select takes focus instead
    const [refocus, markRefocus] = useSwitched();
    const {clear} = select;
    useEffect(() => {
        clear();
        setOpened(null);
    }, [svc, clear]);
    const records = loaded(q.data?.pages);
    const total = q.data?.pages[0]?.totalRecords ?? 0;
    const allLoaded = records.length > 0 && records.every(r => select.has(r.id));

    const remove = (ids: number[]) => confirm.ask({
        title: `Remove ${ids.length === 1 ? "this release" : `${ids.length} releases`} from the blocklist?`,
        message: `${ARR_NAME[svc]} may grab ${ids.length === 1 ? "it" : "them"} again the next time it searches.`,
        confirmLabel: "Remove",
        onConfirm: () => unblock.mutate(ids, {
            onSuccess: () => {
                const left = [...select.picked].filter(id => !ids.includes(id));
                if (select.selecting && !left.length) {
                    select.exit();
                    markRefocus();
                } else select.set(new Set(left));
            },
        }),
    });
    const open = opened ? describeArrRecord(svc, opened) : null;

    return (
        <SectionPage
            actions={canManage ? <SelectButton selecting={select.selecting} disabled={!records.length} onStart={select.start} onDone={select.exit} hasTVPreferredFocus={refocus}/> : undefined}
            footer={canManage && select.selecting ? (
                <SelectBar count={select.picked.size}>
                    <Button variant="flat" onPress={() => select.set(allLoaded ? new Set() : new Set(records.map(r => r.id)))}>
                        {allLoaded ? "Clear" : "Select all loaded"}
                    </Button>
                    <Button color="danger" icon="mdi:playlist-remove" isDisabled={!select.picked.size} isLoading={unblock.isPending}
                            onPress={() => remove([...select.picked])}>Remove</Button>
                </SelectBar>
            ) : undefined}>
            {strip}
            {q.isLoading ? <Loading/> : q.isError ? (
                <Failed title={`Could not load the ${ARR_NAME[svc]} blocklist`} error={q.error} onRetry={() => void q.refetch()}/>
            ) : !records.length ? (
                <Empty icon="mdi:cancel" title="Nothing is blocklisted"
                       text={`Releases that fail, or that someone marks as failed, land here so ${ARR_NAME[svc]} doesn't grab them again.`}/>
            ) : (
                <Group title={`${total.toLocaleString()} blocked ${total === 1 ? "release" : "releases"}`}>
                    {records.map((b, i) => {
                        const {title, poster} = describeArrRecord(svc, b);
                        return (
                            <Line key={b.id} title={title} subtitle={b.sourceTitle} thumb={{uri: poster}}
                                  meta={[b.quality?.quality?.name, b.indexer, arrWhen(b.date)]}
                                  check={select.selecting ? select.has(b.id) : undefined} onFocus={() => nearEnd(i, records.length, q)}
                                  onPress={() => (select.selecting ? select.toggle(b.id) : setOpened(b))}/>
                        );
                    })}
                    <MoreRow q={q} left={total - records.length}/>
                </Group>
            )}
            {!canManage && records.length ? <Note>Your role can't change the blocklist.</Note> : null}
            <DetailsPanel isOpen={!!opened} onClose={() => setOpened(null)} title={open?.title ?? ""}
                          facts={opened ? [
                              {label: "Release", value: opened.sourceTitle},
                              ...opened.message ? [{label: "Why", value: opened.message}] : [],
                              ...opened.indexer ? [{label: "Indexer", value: opened.indexer}] : [],
                              ...opened.quality?.quality?.name ? [{label: "Quality", value: opened.quality.quality.name}] : [],
                              {label: "When", value: arrWhen(opened.date)},
                          ] : []}
                          actions={opened && canManage ? [{
                              label: "Remove from the blocklist", icon: "mdi:playlist-remove", danger: true,
                              onPress: () => {
                                  const id = opened.id;
                                  setOpened(null);
                                  setTimeout(() => remove([id]), 200);
                              },
                          }] : []}/>
            {confirm.dialog}
        </SectionPage>
    );
}

export function Blocklist() {
    const {source, strip, gate} = useArrSource();
    if (gate || !source || source === "all") return <SectionPage>{gate}</SectionPage>;
    return <BlocklistFor svc={source} strip={strip}/>;
}
