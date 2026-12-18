// Import folders on the TV, the phone's (the web's LibraryImport): folders in
// Sonarr's and Radarr's root folders that no series or movie uses yet, each
// with a guess at what it is. OK ticks a folder; Change beside it searches
// for the right title; the bar's Import shows what will be added, with the
// options they're added with, before it adds them. Needs arr.manage.
import {type ReactNode, useMemo, useState} from "react";
import {View} from "react-native";
import {useQueries, useQueryClient} from "@tanstack/react-query";
import {ARR_NAME, type ArrLookup, type ArrService, arrPoster, type UnmappedFolder, useRadarrProfiles, useSonarrProfiles} from "@playarr/core";
import {Button} from "@playarr/ui-native";
import {
    defaultImportOptions, errText, folderGuess, folderGuessKey, IMPORT_PAGE, importBody, importNoun, type ImportOptions, lookupLabel, MIN_AVAILABILITY,
    RADARR_IMPORT_MONITOR, SERIES_TYPES, SONARR_IMPORT_MONITOR, useArrLookup, useDebounced, useImportFolders, useUnmappedFolders,
} from "@playarr/app-native";
import {TabStrip} from "../../ui";
import {ChoiceRow, Empty, Failed, Group, InfoRow, Loading, Note, Row, SectionPage, TextRow, ToggleRow} from "../kit";
import {Line, ListHead, SelectBar, usePage, useSwitched} from "./ui";

type Page = { kind: "options"; fromReview?: boolean } | { kind: "review" } | { kind: "match"; folder: UnmappedFolder };

/** Search the arr for the right series or movie when the first guess is wrong. */
function MatchPage({svc, folder, onPick}: { svc: ArrService; folder: UnmappedFolder; onPick: (m: ArrLookup) => void }) {
    const [term, setTerm] = useState(folder.name);
    const debounced = useDebounced(term.trim());
    const {data, isFetching, isError, error} = useArrLookup(svc, debounced);
    return (
        <SectionPage title={`Match ${folder.name}`} description="Pick the title this folder holds. Back keeps the guess.">
            <Group>
                <Row label="Folder" value={folder.path} chevron={false} hasTVPreferredFocus/>
                <TextRow label={`Search ${ARR_NAME[svc]}`} value={term} onChange={setTerm} webPath={false} canBeEmpty={false}
                         detail="A name, or the TVDB or TMDB id"/>
            </Group>
            {isFetching ? <Loading/> : isError ? <Note tone="danger">{errText(error)}</Note> : data?.length === 0 ? (
                <Empty icon="mdi:magnify-close" title="Nothing found" text="Try another name, or the TVDB or TMDB id."/>
            ) : data?.length ? (
                <Group title="Results">
                    {data.slice(0, 20).map((m, i) => {
                        const added = !!m.id;
                        return (
                            <Line key={`${m.tvdbId ?? m.tmdbId ?? i}`} title={lookupLabel(m)} thumb={{uri: arrPoster(m.images)}} dim={added}
                                  subtitle={m.network ?? m.studio} meta={[m.overview]} chips={[added ? {label: "Already added"} : null]}
                                  onPress={added ? undefined : () => onPick(m)}/>
                        );
                    })}
                </Group>
            ) : null}
        </SectionPage>
    );
}

function Importer({svc, strip}: { svc: ArrService; strip: ReactNode }) {
    const sonarr = svc === "sonarr";
    const qc = useQueryClient();
    const {data: roots, isLoading, isError, error, refetch, isFetching} = useUnmappedFolders(svc);
    const sonarrProfiles = useSonarrProfiles(sonarr), radarrProfiles = useRadarrProfiles(!sonarr);
    const profiles = (sonarr ? sonarrProfiles.data : radarrProfiles.data) ?? [];
    const importer = useImportFolders(svc);
    const page = usePage<Page>();
    // Focus for what the bar or the page buttons take away: Clear (the bar goes), Previous or Next page (the lines change, the button may turn off)
    const [cleared, markCleared] = useSwitched();
    const [paged, markPaged] = useSwitched();

    const [rootId, setRootId] = useState("");
    const [pageNo, setPageNo] = useState(1);
    const [chosen, setChosen] = useState<Map<string, ArrLookup>>(new Map());
    const [ticked, setTicked] = useState<Map<string, boolean>>(new Map());
    const [opts, setOpts] = useState<ImportOptions>(() => defaultImportOptions(svc));
    const set = <K extends keyof ImportOptions>(key: K) => (value: ImportOptions[K]) => setOpts(o => ({...o, [key]: value}));

    const withFolders = useMemo(() => (roots ?? []).filter(r => (r.unmappedFolders?.length ?? 0) > 0), [roots]);
    const root = withFolders.find(r => String(r.id) === rootId) ?? withFolders[0];
    const folders = useMemo(() => [...(root?.unmappedFolders ?? [])].sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true})), [root]);
    const pages = Math.max(1, Math.ceil(folders.length / IMPORT_PAGE));
    const current = Math.min(pageNo, pages);
    const shown = folders.slice((current - 1) * IMPORT_PAGE, current * IMPORT_PAGE);
    const profile = opts.profile || (profiles[0] ? String(profiles[0].id) : "");

    // Only this page is looked up, so a root with hundreds of folders doesn't send hundreds of lookups at once
    const lookups = useQueries({
        queries: shown.map(f => ({queryKey: folderGuessKey(svc, f.name), queryFn: () => folderGuess(svc, f.name), staleTime: 10 * 60_000, retry: false})),
    });
    const guessed = (f: UnmappedFolder) => qc.getQueryData<ArrLookup[]>(folderGuessKey(svc, f.name))?.[0];
    const matchOf = (f: UnmappedFolder) => chosen.get(f.path) ?? guessed(f);
    const canImport = (f: UnmappedFolder) => {
        const m = matchOf(f);
        return !!m && !m.id;
    };
    const isTicked = (f: UnmappedFolder) => canImport(f) && (ticked.get(f.path) ?? true);
    const picked = folders.filter(isTicked);
    const tick = (f: UnmappedFolder, on: boolean) => setTicked(t => new Map(t).set(f.path, on));
    const pageReady = shown.filter(canImport);
    const allOnPage = pageReady.length > 0 && pageReady.every(isTicked);
    const monitorChoices = sonarr ? SONARR_IMPORT_MONITOR : RADARR_IMPORT_MONITOR;
    const profileOptions = profiles.map(p => ({value: String(p.id), label: p.name}));

    if (isLoading) return <SectionPage>{strip}<Loading/></SectionPage>;
    if (isError || !roots) return <SectionPage>{strip}<Failed title={`${ARR_NAME[svc]} doesn't answer`} error={error} onRetry={() => void refetch()}/></SectionPage>;
    if (!root) {
        return (
            <SectionPage>
                {strip}
                <Empty icon="mdi:folder-check-outline" title="Nothing to import"
                       text={roots.length ? `Every folder in ${ARR_NAME[svc]}'s root folders belongs to a ${sonarr ? "series" : "movie"}.` : `${ARR_NAME[svc]} has no root folders yet.`}/>
            </SectionPage>
        );
    }

    if (page.page?.kind === "match") {
        const folder = page.page.folder;
        return <MatchPage svc={svc} folder={folder} onPick={m => {
            setChosen(c => new Map(c).set(folder.path, m));
            tick(folder, true);
            page.close();
        }}/>;
    }
    if (page.page?.kind === "options") {
        return (
            <SectionPage title="Add them with" description={`How ${ARR_NAME[svc]} adds the folders you import.`}
                         footer={<SelectBar count={picked.length} label="Saved as you change them"><Button color="primary" onPress={() => (page.page?.kind === "options" && page.page.fromReview ? page.open({kind: "review"}, "bar") : page.close())}>Done</Button></SelectBar>}>
                <Group>
                    <Row label="Folders ticked" value={String(picked.length)} chevron={false} hasTVPreferredFocus/>
                    <ChoiceRow label="Quality profile" value={profile} onChange={set("profile")} options={profileOptions}/>
                    <ChoiceRow label="Monitor" value={opts.monitor} onChange={set("monitor")} options={monitorChoices.map(c => ({value: c.key, label: c.label}))}/>
                    {sonarr
                        ? <ChoiceRow label="Series type" value={opts.type} onChange={set("type")} options={SERIES_TYPES.map(c => ({value: c.key, label: c.label}))}/>
                        : <ChoiceRow label="Minimum availability" value={opts.availability} onChange={set("availability")}
                                     options={MIN_AVAILABILITY.map(c => ({value: c.key, label: c.label}))}/>}
                    {sonarr ? <ToggleRow label="Season folders" value={opts.seasonFolder} onChange={set("seasonFolder")}/> : null}
                    <ToggleRow label={`Search for ${sonarr ? "missing episodes" : "the movie"} when added`} value={opts.search} onChange={set("search")}/>
                </Group>
            </SectionPage>
        );
    }
    if (page.page?.kind === "review") {
        const start = () => importer.mutate(picked.map(f => importBody(svc, matchOf(f)!, f, root, {...opts, profile})), {
            onSuccess: () => {
                page.close();
                setTicked(new Map());
                setChosen(new Map());
            },
        });
        return (
            <SectionPage title={`Import ${picked.length} ${importNoun(svc, picked.length)}?`} description={`${ARR_NAME[svc]} keeps the files where they are.`}
                         footer={(
                             <SelectBar count={picked.length} label={`${picked.length} ${importNoun(svc, picked.length)}`}>
                                 <Button variant="flat" onPress={page.close}>Cancel</Button>
                                 <Button variant="flat" icon="mdi:tune-variant" onPress={() => page.open({kind: "options", fromReview: true}, "bar")}>Options</Button>
                                 <Button color="primary" icon="mdi:folder-arrow-down-outline" isDisabled={!profile} isLoading={importer.isPending} onPress={start}>Import</Button>
                             </SelectBar>
                         )}>
                <Group>
                    <Row label="Root folder" value={root.path} chevron={false} hasTVPreferredFocus/>
                    <InfoRow label="Quality profile" value={profiles.find(p => String(p.id) === profile)?.name ?? "–"}/>
                    <InfoRow label="Monitor" value={monitorChoices.find(c => c.key === opts.monitor)?.label ?? opts.monitor}/>
                    <InfoRow label="Search" value={opts.search ? `Yes, ${ARR_NAME[svc]} starts searching` : "No"}/>
                </Group>
                <Group title="Folders">
                    {picked.map(f => <InfoRow key={f.path} label={f.name} value={lookupLabel(matchOf(f)!)}/>)}
                </Group>
            </SectionPage>
        );
    }

    return (
        <SectionPage
            actions={<Button variant="flat" icon="mdi:refresh" isLoading={isFetching} onPress={() => void refetch()}>Rescan</Button>}
            footer={picked.length ? (
                <SelectBar count={picked.length} label={`${picked.length} ${importNoun(svc, picked.length)} ticked`}>
                    <Button variant="flat" onPress={() => {
                        setTicked(new Map(folders.map(f => [f.path, false])));
                        markCleared();
                    }}>Clear</Button>
                    <Button color="primary" icon="mdi:folder-arrow-down-outline" isDisabled={!profile} onPress={() => page.open({kind: "review"}, "bar")}>
                        {`Import ${picked.length}`}
                    </Button>
                </SelectBar>
            ) : undefined}>
            {strip}
            <Note>
                {`Folders in ${ARR_NAME[svc]}'s root folders that no ${sonarr ? "series" : "movie"} uses yet. Check each guess, change the ones that are wrong, then import them.`}
            </Note>
            <Group>
                {withFolders.length > 1 ? (
                    <ChoiceRow label="Root folder" value={String(root.id)} onChange={v => {
                        setRootId(v);
                        setPageNo(1);
                    }} options={withFolders.map(r => ({value: String(r.id), label: `${r.path} · ${r.unmappedFolders?.length}`}))}/>
                ) : <InfoRow label="Root folder" value={root.path}/>}
                <Row label="Add them with" icon="mdi:tune-variant" value={profiles.find(p => String(p.id) === profile)?.name ?? "Choose"}
                     onPress={() => page.open({kind: "options"}, "options")} hasTVPreferredFocus={page.focusBack("options") || page.focusBack("bar")}/>
            </Group>
            <View style={{gap: 6}}>
                <ListHead title={`${folders.length} folders${pages > 1 ? ` · page ${current} of ${pages}` : ""}`}>
                    <Button size="sm" variant="flat" isDisabled={!pageReady.length} hasTVPreferredFocus={cleared} onPress={() => setTicked(t => {
                        const next = new Map(t);
                        for (const f of pageReady) next.set(f.path, !allOnPage);
                        return next;
                    })}>{allOnPage ? "Clear this page" : "Select this page"}</Button>
                </ListHead>
                <Group>
                    {shown.map((f, i) => {
                        const q = lookups[i];
                        const match = matchOf(f);
                        const ok = canImport(f);
                        const line = !match && (q?.isLoading || q?.isFetching) ? "Looking it up…"
                            : q?.isError && !match ? errText(q.error)
                                : match ? `${lookupLabel(match)} · ${match.id ? `Already in ${ARR_NAME[svc]}` : chosen.has(f.path) ? "Chosen by you" : (match.network ?? match.studio ?? "Best guess")}`
                                    : "No match found";
                        return (
                            <View key={f.path} className="flex-row items-center gap-2">
                                <View className="flex-1">
                                    <Line title={f.name} subtitle={line} check={isTicked(f)} dim={!ok} thumb={match ? {uri: arrPoster(match.images)} : undefined}
                                          icon={match ? undefined : "mdi:folder-outline"} hasTVPreferredFocus={page.focusBack(f.path) || (paged && i === 0)}
                                          onPress={ok ? () => tick(f, !isTicked(f)) : () => page.open({kind: "match", folder: f}, f.path)}/>
                                </View>
                                <Button variant="flat" icon="mdi:magnify" accessibilityLabel={`${match ? "Change" : "Find"} the match of ${f.name}`}
                                        onPress={() => page.open({kind: "match", folder: f}, f.path)}>{match ? "Change" : "Find"}</Button>
                            </View>
                        );
                    })}
                </Group>
                {pages > 1 ? (
                    <View className="flex-row justify-center gap-3 pt-1">
                        <Button variant="flat" icon="mdi:chevron-left" isDisabled={current <= 1} onPress={() => {
                            setPageNo(current - 1);
                            markPaged();
                        }}>Previous page</Button>
                        <Button variant="flat" icon="mdi:chevron-right" isDisabled={current >= pages} onPress={() => {
                            setPageNo(current + 1);
                            markPaged();
                        }}>Next page</Button>
                    </View>
                ) : null}
            </View>
        </SectionPage>
    );
}

const TABS = [{key: "sonarr", title: "Series"}, {key: "radarr", title: "Movies"}];

/** Add series and movies for folders already in Sonarr's and Radarr's root folders. */
export default function LibraryImport() {
    const [svc, setSvc] = useState<ArrService>("sonarr");
    const [switched, markSwitched] = useSwitched();
    const strip = (
        <TabStrip inset={12} tabs={TABS} selected={svc} focusSelected={switched} onChange={k => {
            markSwitched();
            setSvc(k as ArrService);
        }}/>
    );
    return <Importer key={svc} svc={svc} strip={strip}/>;
}
