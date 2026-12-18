// Watch history and statistics on the TV, the phone's (apps/mobile/src/server/status.tsx):
// who watched what, when and on which device over 7, 30 or 90 days or all
// time, loading more as focus reaches the end; and the counts of plays,
// titles and people, the most watched titles, who watches most, platforms
// and days of the week. Both need dashboard.view.
import {useMemo, useState} from "react";
import {useInfiniteQuery, useQuery} from "@tanstack/react-query";
import {plexApi, type WatchHistoryFilters} from "@playarr/core";
import {ago, art, WATCH_PERIODS, WEEKDAYS} from "@playarr/app-native";
import {Image, View} from "react-native";
import {DetailsPanel, Empty, Failed, Group, ListRow, Loading, Note, Row, SectionPage} from "../kit";
import {Segments, Tile, Tiles, useShown} from "./ui";

function usePeriod() {
    const [days, setDays] = useState("30");
    const filters = useMemo<WatchHistoryFilters>(() => (days === "0" ? {} : {days: Number(days)}), [days]);
    const picker = <Segments label="Over" options={WATCH_PERIODS} value={days} onChange={setDays}/>;
    return {filters, picker};
}

type Entry = Awaited<ReturnType<typeof plexApi.watchHistory>>["items"][number];

export function WatchHistory() {
    const {filters, picker} = usePeriod();
    const panel = useShown<Entry>();
    const q = useInfiniteQuery({
        queryKey: ["plex", "history", filters],
        queryFn: ({pageParam}) => plexApi.watchHistory(filters, pageParam, 50),
        initialPageParam: 0,
        getNextPageParam: (last, pages) => {
            const loaded = pages.reduce((n, p) => n + p.items.length, 0);
            return last.items.length > 0 && loaded < last.total ? loaded : undefined;
        },
        retry: false,
    });
    const items = q.data?.pages.flatMap(p => p.items) ?? [];
    const more = () => {
        if (q.hasNextPage && !q.isFetchingNextPage) void q.fetchNextPage();
    };
    const e = panel.shown;
    return (
        <SectionPage>
            {picker}
            {q.isLoading ? <Loading/> : q.error && !items.length ? (
                <Failed title="Can't read the history" error={q.error} onRetry={() => void q.refetch()}/>
            ) : !items.length ? <Empty icon="mdi:play-box-multiple-outline" title="Nothing watched"/> : (
                <Group title={`${q.data!.pages[0].total.toLocaleString()} plays`}>
                    {items.map((h, i) => (
                        <ListRow key={h.id} title={h.group_title} icon="mdi:play-circle-outline"
                                 subtitle={[h.subtitle, h.group_title !== h.title ? h.title : null].filter(Boolean).join(" · ") || undefined}
                                 meta={[h.user, h.device ?? h.platform, ago(h.viewed_at)]}
                                 // Coming near the end loads the next page, as the phone's list does when scrolled there
                                 onFocus={i >= items.length - 5 ? more : undefined}
                                 onPress={() => panel.open(h)}/>
                    ))}
                    {/* One row while loading too: swapping it for a spinner would drop the focus on it */}
                    {q.hasNextPage ? (
                        <Row label={q.isFetchingNextPage ? "Loading more…" : q.isFetchNextPageError ? "Couldn't load more · Try again" : "Load more"}
                             icon={q.isFetchNextPageError ? "mdi:refresh" : "mdi:chevron-down"} chevron={false} onPress={more}/>
                    ) : null}
                </Group>
            )}
            <DetailsPanel isOpen={!!e} onClose={panel.close} title={e?.group_title ?? ""}
                          facts={e ? [
                              ...e.group_title !== e.title ? [{label: "Title", value: e.title}] : [],
                              ...e.subtitle ? [{label: "Part", value: e.subtitle}] : [],
                              {label: "Watched by", value: e.user ?? "Someone"},
                              {label: "On", value: [e.device, e.platform].filter(Boolean).join(" · ") || "Unknown"},
                              {label: "When", value: new Date(e.viewed_at * 1000).toLocaleString()},
                          ] : []}>
                {e?.thumb ? (
                    <View className="rounded-medium overflow-hidden bg-content2" style={{width: 96, aspectRatio: 2 / 3}}>
                        <Image source={art(e.thumb, 192, 288)} style={{width: "100%", height: "100%"}}/>
                    </View>
                ) : null}
            </DetailsPanel>
        </SectionPage>
    );
}

function Counts({rows, unit = "plays"}: { rows: { key: string; label: string; plays: number }[]; unit?: string }) {
    const top = Math.max(1, ...rows.map(r => r.plays));
    return <>{rows.map(r => <ListRow key={r.key} title={r.label} meta={[`${r.plays.toLocaleString()} ${unit}`]} progress={r.plays / top}/>)}</>;
}

export function Statistics() {
    const {filters, picker} = usePeriod();
    const {data, isLoading, error, refetch} = useQuery({
        queryKey: ["plex", "history", "stats", filters], queryFn: () => plexApi.watchStats(filters), staleTime: 60_000, retry: false,
    });
    return (
        <SectionPage>
            {picker}
            {isLoading ? <Loading/> : error ? <Failed title="Can't read the statistics" error={error} onRetry={() => void refetch()}/> : data ? (
                <>
                    <Tiles>
                        <Tile label="Plays" value={data.plays.toLocaleString()} icon="mdi:play"/>
                        <Tile label="Titles" value={data.titles.toLocaleString()} icon="mdi:movie-open-outline"/>
                        <Tile label="People" value={data.users.toLocaleString()} icon="mdi:account-multiple-outline"/>
                    </Tiles>
                    {data.truncated ? <Note>There were more plays than Playarr reads; counts are of the newest.</Note> : null}
                    <Group title="Most watched">
                        {data.top_titles.length ? data.top_titles.slice(0, 10).map((t, i) => (
                            <ListRow key={`${t.key}-${i}`} title={t.title} meta={[`${t.plays} plays`, `${t.users} ${t.users === 1 ? "person" : "people"}`]}/>
                        )) : <ListRow title="Nothing watched in this time"/>}
                    </Group>
                    {data.top_users.length ? <Group title="Who watches most"><Counts rows={data.top_users.slice(0, 10)}/></Group> : null}
                    {data.by_platform.length ? <Group title="Platforms"><Counts rows={data.by_platform.slice(0, 8)}/></Group> : null}
                    <Group title="Day of the week">
                        <Counts rows={data.by_weekday.map((plays, i) => ({key: String(i), label: WEEKDAYS[i], plays}))}/>
                    </Group>
                </>
            ) : null}
        </SectionPage>
    );
}
