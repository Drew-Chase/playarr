// Radarr's TMDB collections on the TV, the phone's (the web's
// RadarrCollections): every collection with how many of its movies are
// downloaded. Monitoring one has Radarr add every movie of it. OK opens a
// collection in the section's place: monitoring (saved at once; turning it on
// asks first, as Radarr then adds every movie), the settings
// its movies are added with (saved with Save), a search for the monitored
// ones without a file, and its movies, each opening its TMDB page. Needs
// arr.manage.
import {useEffect, useMemo, useRef, useState} from "react";
import {useRouter} from "expo-router";
import {type RadarrCollection, type RadarrCollectionChange, useRadarrProfiles, useRadarrRootFolders} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button} from "@playarr/ui-native";
import {
    COLLECTION_MOVIE_STATE, type CollectionFilter, collectionCounts, collectionMovieState, filterCollections, MIN_AVAILABILITY, useRadarrCollections,
    useRefreshCollections, useSearchCollection, useUpdateCollection,
} from "@playarr/app-native";
import {tvTmdbHref, TabStrip} from "../../ui";
import {ChoiceRow, Empty, Failed, Group, Loading, Note, Row, SaveBar, SectionPage, SwitchMark, TextRow, ToggleRow, useConfirm} from "../kit";
import {Line, useLeaveGuard, usePage, useSwitched} from "./ui";

function CollectionPage({c, onClose}: { c: RadarrCollection; onClose: () => void }) {
    const router = useRouter();
    const update = useUpdateCollection();
    const search = useSearchCollection();
    const profiles = useRadarrProfiles();
    const roots = useRadarrRootFolders();
    const confirm = useConfirm();
    const [draft, setDraft] = useState<RadarrCollectionChange>({});
    const value = {...c, ...draft};
    // A field set back to the saved value is no change
    const set = <K extends keyof RadarrCollectionChange>(key: K, v: RadarrCollectionChange[K]) => setDraft(d => {
        const {[key]: _, ...rest} = d;
        return v === c[key] ? rest : {...rest, [key]: v};
    });
    const dirty = Object.keys(draft).length > 0;
    // Focus starts on the first row as the page opens (OK on the collection), and only then
    const opening = useRef(true);
    useEffect(() => {
        opening.current = false;
    }, []);
    const guard = useLeaveGuard(dirty, onClose);
    const {have, searchable, absent, total} = collectionCounts(c);
    const rootChoices = useMemo(() => {
        const paths = (roots.data ?? []).map(r => r.path);
        return (c.rootFolderPath && !paths.includes(c.rootFolderPath) ? [c.rootFolderPath, ...paths] : paths).map(p => ({value: p, label: p}));
    }, [roots.data, c.rootFolderPath]);

    return (
        <SectionPage title={c.title}
                     description={`${have} of ${total} downloaded${absent ? ` · ${absent} not added` : ""}${searchable ? ` · ${searchable} without a file` : ""}`}
                     footer={<SaveBar dirty={dirty} saving={update.isPending} onDiscard={() => setDraft({})}
                                      onSave={() => update.mutate({id: c.id, title: c.title, change: draft}, {onSuccess: () => setDraft({})})}/>}>
            {c.overview ? <Note>{c.overview}</Note> : null}
            <Group>
                {/* Focus starts here as the page opens; turning monitoring on asks first, as a double OK on the collection would land here */}
                <Row label="Monitor this collection" detail="Radarr adds every movie of it, now and as new ones come out" chevron={false}
                     hasTVPreferredFocus={opening.current} disabled={update.isPending} right={<SwitchMark on={c.monitored}/>}
                     onPress={() => {
                         if (c.monitored) update.mutate({id: c.id, title: c.title, change: {monitored: false}});
                         else confirm.ask({
                             title: `Monitor ${c.title}?`, danger: false, confirmLabel: "Monitor",
                             message: `Radarr adds every movie of it (${absent} not added yet) and the ones that come out later.`,
                             onConfirm: () => update.mutate({id: c.id, title: c.title, change: {monitored: true}}),
                         });
                     }}/>
            </Group>
            <Group title="Movies are added with">
                <ChoiceRow label="Quality profile" value={String(value.qualityProfileId)} disabled={profiles.isLoading}
                           options={(profiles.data ?? []).map(p => ({value: String(p.id), label: p.name}))}
                           onChange={v => set("qualityProfileId", Number(v))}/>
                <ChoiceRow label="Root folder" value={value.rootFolderPath ?? ""} options={rootChoices} disabled={roots.isLoading}
                           onChange={v => set("rootFolderPath", v)}/>
                <ChoiceRow label="Minimum availability" value={value.minimumAvailability} options={MIN_AVAILABILITY.map(a => ({value: a.key, label: a.label}))}
                           onChange={v => set("minimumAvailability", v)}/>
                <ToggleRow label="Search for movies when they're added" value={value.searchOnAdd} onChange={v => set("searchOnAdd", v)}/>
            </Group>
            <Group title="Movies" right={(
                <Button size="sm" variant="flat" color="primary" icon="mdi:magnify" isDisabled={!searchable} isLoading={search.isPending}
                        onPress={() => search.mutate({id: c.id, title: c.title, count: searchable})}>{`Search ${searchable || ""} missing`}</Button>
            )}>
                {c.movies.map(m => {
                    const s = COLLECTION_MOVIE_STATE[collectionMovieState(m)];
                    return (
                        <Line key={m.tmdbId} title={`${m.title}${m.year ? ` (${m.year})` : ""}`} thumb={{uri: m.poster, icon: "mdi:movie-outline"}}
                              dim={m.movieId == null} chips={[{label: s.label, tone: s.color}]}
                              onPress={() => router.push(tvTmdbHref("movie", m.tmdbId, m.title))}/>
                    );
                })}
            </Group>
            {guard}
            {confirm.dialog}
        </SectionPage>
    );
}

export default function Collections() {
    const {data, isLoading, error, refetch} = useRadarrCollections();
    const refresh = useRefreshCollections();
    const ask = useConfirm();
    const [filter, setFilter] = useState<CollectionFilter>("all");
    const [switched, markSwitched] = useSwitched();
    const [term, setTerm] = useState("");
    const page = usePage<number>();
    const shown = useMemo(() => filterCollections(data, term, filter), [data, term, filter]);

    if (isLoading) return <SectionPage><Loading/></SectionPage>;
    if (!data) return <SectionPage><Failed title="Radarr doesn't answer" error={error} onRetry={() => void refetch()}/></SectionPage>;
    const opened = page.page !== null ? data.find(c => c.id === page.page) : undefined;
    if (opened) return <CollectionPage c={opened} onClose={page.close}/>;

    return (
        <SectionPage actions={<Button variant="flat" icon="mdi:refresh" isLoading={refresh.isPending} onPress={() => ask.ask({
            title: "Refresh from TMDB?", danger: false, confirmLabel: "Refresh",
            message: "Radarr reads every collection from TMDB again. It takes a while and runs in the background.",
            onConfirm: () => refresh.mutate(),
        })}>Refresh from TMDB</Button>}>
            <TabStrip inset={12} selected={filter} focusSelected={switched} onChange={k => {
                markSwitched();
                setFilter(k as CollectionFilter);
            }} tabs={[
                {key: "all", title: `All ${data.length}`},
                {key: "monitored", title: `Monitored ${data.filter(c => c.monitored).length}`},
                {key: "incomplete", title: "Incomplete"},
            ]}/>
            <Group>
                <TextRow label="Search" value={term} onChange={setTerm} empty="Every collection" webPath={false} placeholder="A collection or one of its movies"/>
            </Group>
            {!shown.length ? (
                <Empty icon="mdi:movie-roll" title={data.length ? "No collection matches" : "No collections yet"}
                       text={data.length ? "Try another name or filter." : "Radarr lists a collection once it has one of its movies."}/>
            ) : (
                <Group title={`${shown.length} collections`}>
                    {shown.map(c => {
                        const {have, total} = collectionCounts(c);
                        return (
                            <Line key={c.id} title={c.title} thumb={{uri: c.poster, icon: "mdi:movie-roll"}} subtitle={`${have} of ${total} downloaded`}
                                  chips={[c.monitored ? {label: "Monitored", tone: "primary"} : null]}
                                  progress={total ? (have / total) * 100 : 0} progressColor={have === total ? colors.primary.DEFAULT : colors.warning.DEFAULT}
                                  hasTVPreferredFocus={page.focusBack(String(c.id))} onPress={() => page.open(c.id, String(c.id))}/>
                        );
                    })}
                </Group>
            )}
            {ask.dialog}
        </SectionPage>
    );
}
