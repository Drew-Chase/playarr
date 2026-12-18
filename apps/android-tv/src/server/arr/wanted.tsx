// Missing and Cutoff unmet on the TV, the phone's Wanted lists (the web's
// Activity page): the episodes or movies without a file, or below their
// quality cutoff, a page at a time. OK on a line shows it, with a search for
// it; Select picks many for one search; Search all asks first. Seeing needs
// activity.view, searching arr.manage.
import {type ReactNode, useEffect, useState} from "react";
import {ARR_NAME, type ArrService, type WantedList} from "@playarr/core";
import {Button} from "@playarr/ui-native";
import {arrDay, errText, loaded, useCan, useWanted, useWantedSearch, wantedRow, type WantedRow} from "@playarr/app-native";
import {DetailsPanel, Empty, Failed, Group, Loading, SectionPage, ToggleRow, useConfirm} from "../kit";
import {Line, MoreRow, nearEnd, SelectBar, SelectButton, useArrSource, useSelect, useSwitched} from "./ui";

/** One arr's list. The strip stays mounted (it has focus while it switches arr); the picks are cleared instead. */
function WantedFor({svc, list, strip}: { svc: ArrService; list: WantedList; strip: ReactNode }) {
    const canSearch = useCan()("arr.manage");
    const [monitored, setMonitored] = useState(true);
    const [opened, setOpened] = useState<WantedRow | null>(null);
    const select = useSelect();
    const q = useWanted(svc, list, monitored);
    const search = useWantedSearch(svc);
    const confirm = useConfirm();
    // The bar (with focus on its Search) goes when the search is sent: Select takes focus instead
    const [refocus, markRefocus] = useSwitched();
    const {clear} = select;
    useEffect(() => {
        clear();
        setOpened(null);
    }, [svc, clear]);
    const rows = loaded(q.data?.pages).map(r => wantedRow(svc, r));
    const total = q.data?.pages[0]?.totalRecords ?? 0;
    const noun = svc === "sonarr" ? "episodes" : "movies";
    const one = noun.slice(0, -1);
    const allLoaded = rows.length > 0 && rows.every(r => select.has(r.id));
    const searchAll = () => confirm.ask({
        title: `Search all ${total.toLocaleString()} ${noun}?`,
        message: `${ARR_NAME[svc]} searches your indexers for every ${list === "missing" ? "missing" : "below-cutoff"} ${one}. On a long list this can take a while and use a lot of indexer API calls.`,
        confirmLabel: "Search all", danger: false,
        onConfirm: () => search.all.mutate(list),
    });

    const body = q.isLoading ? <Loading/> : q.isError ? (
        <Failed title={`Could not load the list from ${ARR_NAME[svc]}`} onRetry={() => void q.refetch()}
                error={svc === "radarr" && /not found/i.test(errText(q.error)) ? new Error("Wanted lists need Radarr 5 or later.") : q.error}/>
    ) : !rows.length ? (
        <Empty icon={list === "missing" ? "mdi:check-all" : "mdi:star-check-outline"}
               title={list === "missing" ? `No missing ${noun}` : `Every ${one} meets its cutoff`}
               text={monitored ? `Only monitored ${noun} are counted.` : undefined}/>
    ) : (
        <Group title={`${total.toLocaleString()} ${noun}`}>
            {rows.map((row, i) => (
                <Line key={row.id} title={row.title} subtitle={row.sub} thumb={{uri: row.poster}} meta={[row.quality, arrDay(row.date)]}
                      check={select.selecting ? select.has(row.id) : undefined} onFocus={() => nearEnd(i, rows.length, q)}
                      onPress={() => (select.selecting ? select.toggle(row.id) : setOpened(row))}/>
            ))}
            <MoreRow q={q} left={total - rows.length}/>
        </Group>
    );

    return (
        <SectionPage
            actions={canSearch ? <>
                <Button variant="flat" icon="mdi:magnify-expand" isDisabled={total === 0} isLoading={search.all.isPending} onPress={searchAll}>Search all</Button>
                <SelectButton selecting={select.selecting} disabled={!rows.length} onStart={select.start} onDone={select.exit} hasTVPreferredFocus={refocus}/>
            </> : undefined}
            footer={canSearch && select.selecting ? (
                <SelectBar count={select.picked.size}>
                    <Button variant="flat" onPress={() => select.set(allLoaded ? new Set() : new Set(rows.map(r => r.id)))}>
                        {allLoaded ? "Clear" : "Select all loaded"}
                    </Button>
                    <Button color="primary" icon="mdi:magnify" isDisabled={!select.picked.size} isLoading={search.items.isPending}
                            onPress={() => search.items.mutate([...select.picked], {
                                onSuccess: () => {
                                    select.exit();
                                    markRefocus();
                                },
                            })}>Search</Button>
                </SelectBar>
            ) : undefined}>
            {strip}
            <Group>
                <ToggleRow label="Monitored only" detail={`Leave out ${noun} ${ARR_NAME[svc]} doesn't monitor.`} value={monitored}
                           onChange={v => {
                               setMonitored(v);
                               select.clear();
                           }}/>
            </Group>
            {body}
            <DetailsPanel isOpen={!!opened} onClose={() => setOpened(null)} title={opened?.title ?? ""}
                          facts={opened ? [
                              ...opened.sub ? [{label: svc === "sonarr" ? "Episode" : "Year", value: opened.sub}] : [],
                              ...opened.quality ? [{label: "Has", value: opened.quality}] : [],
                              ...arrDay(opened.date) ? [{label: svc === "sonarr" ? "Aired" : "Released", value: arrDay(opened.date)!}] : [],
                          ] : []}
                          actions={opened && canSearch ? [{
                              label: "Search for it", icon: "mdi:magnify", detail: `${ARR_NAME[svc]} searches your indexers now`,
                              onPress: () => {
                                  search.items.mutate([opened.id]);
                                  setOpened(null);
                              },
                          }] : []}/>
            {confirm.dialog}
        </SectionPage>
    );
}

function Wanted({list}: { list: WantedList }) {
    const {source, strip, gate} = useArrSource();
    if (gate || !source || source === "all") return <SectionPage>{gate}</SectionPage>;
    return <WantedFor svc={source} list={list} strip={strip}/>;
}

export const Missing = () => <Wanted list="missing"/>;
export const Cutoff = () => <Wanted list="cutoff"/>;
