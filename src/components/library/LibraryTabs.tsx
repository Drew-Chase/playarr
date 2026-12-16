import {useMemo, useState} from "react";
import {Link, useSearchParams} from "react-router-dom";
import {Button, Input, Spinner, Tab, Tabs} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQuery} from "@tanstack/react-query";
import {browseApi, type Folder} from "../../lib/browse.ts";
import {isMusic} from "../../lib/music.ts";
import type {SmartItemType} from "../../lib/smart.ts";
import type {PlexLibrary, PlexMediaItem} from "../../lib/types.ts";
import ContentRow from "../layout/ContentRow.tsx";
import MediaCard from "../media/MediaCard.tsx";
import {useFilterValues} from "../media/RuleRow.tsx";

function Empty({icon, title, hint}: { icon: string; title: string; hint: string }) {
    return (
        <div className="flex flex-col items-center text-center py-20 gap-3">
            <div className="w-16 h-16 rounded-2xl bg-content2 flex items-center justify-center">
                <Icon icon={icon} width="32" className="text-default-400"/>
            </div>
            <p className="font-semibold">{title}</p>
            <p className="text-sm text-default-500">{hint}</p>
        </div>
    );
}

const Loading = () => <div className="flex justify-center py-20"><Spinner/></div>;
const Failed = ({onRetry}: { onRetry: () => void }) => (
    <div className="flex flex-col items-center py-20 gap-3">
        <p className="text-default-500">Plex didn't answer.</p>
        <Button size="sm" radius="full" variant="flat" onPress={onRetry}>Try again</Button>
    </div>
);

/* Recommended ───────────────────────────────────────────────────────────── */

/** Plex's recommendation rows for one library. */
export function RecommendedTab({library}: { library: PlexLibrary }) {
    const {data: hubs, isLoading, isError, refetch} = useQuery({
        queryKey: ["plex", "library", library.key, "hubs"],
        queryFn: () => browseApi.hubs(library.key),
    });
    if (isLoading) return <Loading/>;
    if (isError) return <Failed onRetry={() => void refetch()}/>;
    // Music libraries also list stations and playlists, which have pages of their own
    const musical = library.type === "artist";
    const rows = (hubs ?? []).map(h => musical ? {...h, items: h.items.filter(isMusic)} : h).filter(h => h.items.length);
    if (!rows.length) return <Empty icon="mdi:star-outline" title="Nothing to recommend yet" hint="Plex fills this tab as the library grows and you use it."/>;
    return (
        <div className="mt-6 -mx-4 md:-mx-12 lg:-mx-16">
            {rows.map(hub => (
                <ContentRow key={hub.id} title={hub.title} itemWidth={musical ? 196 : undefined}>
                    {hub.items.map(item => <MediaCard key={item.ratingKey} item={item} width={musical ? 180 : 220} showProgress/>)}
                </ContentRow>
            ))}
        </div>
    );
}

/* Categories ────────────────────────────────────────────────────────────── */

const CATEGORIES: Record<string, { field: string; title: string; type?: SmartItemType }[]> = {
    movie: [
        {field: "genre", title: "Genre"}, {field: "decade", title: "Decade"}, {field: "year", title: "Year"},
        {field: "contentRating", title: "Content rating"}, {field: "director", title: "Director"}, {field: "actor", title: "Actor"},
        {field: "studio", title: "Studio"}, {field: "country", title: "Country"}, {field: "resolution", title: "Resolution"},
    ],
    show: [
        {field: "show.genre", title: "Genre"}, {field: "show.network", title: "Network"}, {field: "show.decade", title: "Decade"}, {field: "show.year", title: "Year"},
        {field: "show.contentRating", title: "Content rating"}, {field: "show.actor", title: "Actor"}, {field: "show.studio", title: "Studio"},
        {field: "show.country", title: "Country"},
    ],
    // Albums and artists each have genres and moods of their own
    artist: [
        {field: "album.genre", title: "Genre", type: "album"}, {field: "album.mood", title: "Mood", type: "album"}, {field: "album.style", title: "Style", type: "album"},
        {field: "album.decade", title: "Decade", type: "album"}, {field: "album.year", title: "Year", type: "album"}, {field: "album.studio", title: "Label", type: "album"},
        {field: "artist.genre", title: "Artist genre"}, {field: "artist.country", title: "Artist country"},
    ],
};
/** Lists of people run to thousands; past this many, searching is quicker than scrolling. */
const MOST = 300;

/** Browse by genre, year, cast and so on; a category opens the library filtered by it. */
export function CategoriesTab({library}: { library: PlexLibrary }) {
    const [params, setParams] = useSearchParams();
    const [search, setSearch] = useState("");
    const categories = CATEGORIES[library.type] ?? [];
    const by = categories.find(c => c.field === params.get("by")) ?? categories[0];
    const {data: values, isLoading, isError, refetch} = useFilterValues(library.key, by.type ?? library.type as SmartItemType, by.field);
    const found = useMemo(() => {
        const q = search.trim().toLowerCase();
        return (values ?? []).filter(v => v.title?.toLowerCase().includes(q));
    }, [values, search]);

    return (
        <div className="mt-6 flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-3">
                <div className="overflow-x-auto max-w-full">
                    <Tabs aria-label="Browse by" radius="full" size="sm" color="primary" selectedKey={by.field}
                          onSelectionChange={k => {
                              if (k === by.field) return;
                              setSearch("");
                              setParams({tab: "categories", by: String(k)}, {replace: true});
                          }}
                          classNames={{tabList: "bg-content2/80 ring-1 ring-white/5 p-1", tab: "px-4 h-8", tabContent: "font-semibold text-default-600"}}>
                        {categories.map(c => <Tab key={c.field} title={c.title}/>)}
                    </Tabs>
                </div>
                {(values?.length ?? 0) > 40 && (
                    <Input size="sm" radius="full" className="w-full sm:w-60 sm:ml-auto" aria-label={`Search ${by.title.toLowerCase()}`}
                           placeholder={`Search ${values!.length.toLocaleString()}`} value={search} onValueChange={setSearch} isClearable onClear={() => setSearch("")}
                           startContent={<Icon icon="mdi:magnify" width="16" className="text-default-400"/>}/>
                )}
            </div>
            {isLoading ? <Loading/> : isError ? <Failed onRetry={() => void refetch()}/> : !found.length ? (
                <Empty icon="mdi:shape-outline" title={search ? "No matches" : "Nothing to browse"}
                       hint={search ? "Try another spelling." : `Nothing in this library has a ${by.title.toLowerCase()}.`}/>
            ) : (
                <>
                    <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6 gap-3">
                        {found.slice(0, MOST).map(v => (
                            <li key={v.value}>
                                <Link to={`/library/${library.key}?${new URLSearchParams({...(by.type && {type: by.type}), f: `${by.field}=${v.value}`})}`}
                                      className="flex items-center h-16 px-4 rounded-xl bg-content1 ring-1 ring-white/5 font-semibold hover:bg-content2 hover:ring-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary transition">
                                    <span className="truncate" title={v.title}>{v.title}</span>
                                </Link>
                            </li>
                        ))}
                    </ul>
                    {found.length > MOST && (
                        <p className="text-sm text-default-500 text-center">The first {MOST} of {found.length.toLocaleString()}. Search to find the rest.</p>
                    )}
                </>
            )}
        </div>
    );
}

/* Folders ───────────────────────────────────────────────────────────────── */

interface Crumb {
    id: string;
    title: string;
}

/** The trail of open folders is kept in the URL, so Back goes up a level. */
function readTrail(params: URLSearchParams): Crumb[] {
    return params.getAll("in").flatMap(part => {
        const at = part.indexOf(":");
        return at > 0 && /^\d+$/.test(part.slice(0, at)) ? [{id: part.slice(0, at), title: part.slice(at + 1)}] : [];
    });
}

const folderPath = (trail: Crumb[]) => {
    const p = new URLSearchParams({tab: "folders"});
    for (const c of trail) p.append("in", `${c.id}:${c.title}`);
    return `?${p}`;
};

/** The library as it is laid out on disk. */
export function FoldersTab({library}: { library: PlexLibrary }) {
    const [params] = useSearchParams();
    const trail = readTrail(params);
    const parent = trail[trail.length - 1]?.id;
    const [search, setSearch] = useState("");
    const {data, isLoading, isError, refetch} = useQuery({
        queryKey: ["plex", "library", library.key, "folders", parent ?? ""],
        queryFn: () => browseApi.folders(library.key, parent),
    });
    const q = search.trim().toLowerCase();
    const found = (data ?? []).filter(e => !q || e.title.toLowerCase().includes(q));
    const folders: Folder[] = [];
    const titles: PlexMediaItem[] = [];
    for (const e of found) {
        if ("folder" in e) folders.push(e);
        else titles.push(e);
    }

    return (
        <div className="mt-6 flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-3">
                <nav aria-label="Folder" className="flex flex-wrap items-center gap-1 text-sm min-w-0">
                    {[{id: "", title: library.title}, ...trail].map((c, i, all) => (
                        <span key={c.id} className="flex items-center gap-1 min-w-0">
                            {i > 0 && <Icon icon="mdi:chevron-right" width="16" className="text-default-400"/>}
                            {i === all.length - 1
                                ? <span className="font-semibold truncate" aria-current="page">{c.title}</span>
                                : <Link to={folderPath(trail.slice(0, i))} onClick={() => setSearch("")} className="text-default-500 hover:text-foreground truncate">{c.title}</Link>}
                        </span>
                    ))}
                </nav>
                {(data?.length ?? 0) > 40 && (
                    <Input size="sm" radius="full" className="w-full sm:w-60 sm:ml-auto" aria-label="Search this folder" placeholder={`Search ${data!.length.toLocaleString()}`}
                           value={search} onValueChange={setSearch} isClearable onClear={() => setSearch("")}
                           startContent={<Icon icon="mdi:magnify" width="16" className="text-default-400"/>}/>
                )}
            </div>
            {isLoading ? <Loading/> : isError ? <Failed onRetry={() => void refetch()}/> : !found.length ? (
                <Empty icon="mdi:folder-open-outline" title={q ? "No matches" : "This folder is empty"} hint={q ? "Try another name." : "Plex found nothing to play here."}/>
            ) : (
                <>
                    {folders.length > 0 && (
                        <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-2">
                            {folders.map(f => (
                                // Thousands of folders are cheap as long as the browser skips the ones off screen
                                <li key={f.folder} style={{contentVisibility: "auto", containIntrinsicSize: "auto 48px"}}>
                                    <Link to={folderPath([...trail, {id: f.folder, title: f.title}])} onClick={() => setSearch("")}
                                          className="flex items-center gap-3 h-12 px-4 rounded-xl bg-content1 hover:bg-content2 focus-visible:outline-none focus-visible:bg-content3 transition-colors">
                                        <Icon icon="mdi:folder" width="20" className="text-primary shrink-0"/>
                                        <span className="truncate text-sm" title={f.title}>{f.title}</span>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                    {titles.length > 0 && (
                        <div><div className="grid-posters">{titles.map(t => <MediaCard key={t.ratingKey} item={t} showProgress lazy/>)}</div></div>
                    )}
                </>
            )}
        </div>
    );
}
