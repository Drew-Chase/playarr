import {type ReactNode, useState} from "react";
import {Button, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useQuery} from "@tanstack/react-query";
import {Link, Navigate, useSearchParams} from "react-router-dom";
import ContentRow from "../components/layout/ContentRow.tsx";
import {BreadcrumbTrail, type Crumb, Summary} from "../components/media/DetailLayout.tsx";
import ItemMenu from "../components/media/ItemMenu.tsx";
import Cover from "../components/music/Cover.tsx";
import MusicCard from "../components/music/MusicCard.tsx";
import {TrackRow} from "../components/music/TrackRow.tsx";
import {useChildren, useLibraries} from "../hooks/usePlex.ts";
import {usePlayActions} from "../hooks/usePlayActions.ts";
import {coverUrl, music, musicPath} from "../lib/music.ts";
import {plexApi} from "../lib/plex.ts";
import type {PlexMediaItem, PlexTag} from "../lib/types.ts";
import {formatDuration} from "../lib/utils.ts";

/* Shared ───────────────────────────────────────────────────────────────── */

/** Genres, moods and styles, each leading to what else in the library has it. */
function Tags({item, kind}: { item: PlexMediaItem; kind: "artist" | "album" }) {
    const groups: [string, PlexTag[] | undefined][] = [["genre", item.Genre], ["style", item.Style], ["mood", item.Mood]];
    const tags = groups.flatMap(([field, list]) => (list ?? []).map(t => ({...t, field})));
    const [all, setAll] = useState(false);
    if (!tags.length) return null;
    const look = "inline-flex items-center h-7 px-3 rounded-full bg-content2 text-xs text-default-600";
    return (
        <div className="flex flex-wrap gap-2">
            {(all ? tags : tags.slice(0, 8)).map(t => t.id && item.librarySectionID ? (
                <Link key={`${t.field}${t.tag}`} className={`${look} hover:bg-content3 hover:text-foreground transition-colors`}
                      to={`/library/${item.librarySectionID}?${new URLSearchParams({...(kind === "album" && {type: "album"}), f: `${kind}.${t.field}=${t.id}`})}`}>{t.tag}</Link>
            ) : <span key={`${t.field}${t.tag}`} className={look}>{t.tag}</span>)}
            {!all && tags.length > 8 && <button type="button" className={`${look} text-primary`} onClick={() => setAll(true)}>+{tags.length - 8}</button>}
        </div>
    );
}

function Header({item, eyebrow, facts, round, children}: { item: PlexMediaItem; eyebrow: string; facts: ReactNode; round?: boolean; children?: ReactNode }) {
    const playback = usePlayActions(item);
    const {data: libraries} = useLibraries();
    const library = libraries?.find(l => l.key === String(item.librarySectionID));
    const crumbs: Crumb[] = [];
    if (library) crumbs.push({label: library.title, href: `/library/${library.key}`});
    if (item.type === "album" && item.parentRatingKey && item.parentTitle) crumbs.push({label: item.parentTitle, href: `/detail/${item.parentRatingKey}`});
    crumbs.push({label: item.title});
    return (
        <header className="relative -mt-16 pt-20 pb-8 px-4 md:px-12 lg:px-16 overflow-hidden">
            <div className="absolute inset-0 bg-cover bg-center blur-3xl scale-125 opacity-35" style={{backgroundImage: `url("${coverUrl(item, 160)}")`}} aria-hidden/>
            <div className="absolute inset-0 bg-gradient-to-b from-transparent to-background" aria-hidden/>
            <div className="relative">
                <BreadcrumbTrail crumbs={crumbs}/>
                <div className="flex flex-col sm:flex-row sm:items-end gap-6 md:gap-8">
                    <div className={`w-44 md:w-60 shrink-0 shadow-2xl ${round ? "rounded-full" : "rounded-xl"}`}><Cover item={item} size={600}/></div>
                    <div className="min-w-0 flex flex-col gap-3">
                        <p className="text-sm font-medium text-default-600">{eyebrow}</p>
                        <h1 className="text-3xl md:text-5xl font-extrabold break-words [text-wrap:balance]">{item.title}</h1>
                        <div className="text-sm text-default-600">{facts}</div>
                        <div className="flex items-center gap-3 mt-2">
                            <Button radius="full" color="primary" className="font-semibold px-6" startContent={<Icon icon="mdi:play" width="22"/>} onPress={playback.play}>Play</Button>
                            <Button radius="full" variant="flat" className="font-semibold" startContent={<Icon icon="mdi:shuffle-variant" width="18"/>} onPress={playback.shuffle}>Shuffle</Button>
                            <ItemMenu item={item} isWatched={false} playback={playback}>
                                <Button isIconOnly radius="full" variant="flat" aria-label={`More for ${item.title}`}><Icon icon="mdi:dots-vertical" width="20"/></Button>
                            </ItemMenu>
                        </div>
                    </div>
                </div>
                {children}
            </div>
        </header>
    );
}

const count = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;

/* Artist ────────────────────────────────────────────────────────────────── */

const has = (album: PlexMediaItem, ...tags: string[]) =>
    [...album.Format ?? [], ...album.Subformat ?? []].some(t => tags.includes(t.tag.toLowerCase()));

/** Which part of the discography an album belongs to. Plex only says so for albums it knows. */
function release(album: PlexMediaItem): string {
    if (has(album, "live")) return "Live";
    if (has(album, "compilation")) return "Compilations";
    if (has(album, "single", "ep")) return "Singles & EPs";
    return "Albums";
}

const RELEASES = ["Albums", "Singles & EPs", "Live", "Compilations"];

function Artist({item}: { item: PlexMediaItem }) {
    const id = item.ratingKey;
    const {data: albums, isLoading, isError, refetch} = useChildren(id);
    const popular = useQuery({queryKey: ["plex", "popular", id], queryFn: () => plexApi.getPopularTracks(id), staleTime: 300_000});
    const similar = useQuery({queryKey: ["plex", "related", id], queryFn: () => plexApi.getRelated(id)});
    const [more, setMore] = useState(false);
    const [only, setOnly] = useState<string | null>(null);
    const newest = [...albums ?? []].sort((a, b) => (b.originallyAvailableAt ?? String(b.year ?? "")).localeCompare(a.originallyAvailableAt ?? String(a.year ?? "")));
    const kinds = RELEASES.filter(k => newest.some(a => release(a) === k));
    const kind = only && kinds.includes(only) ? only : null;
    const tracks = popular.data ?? [];
    const others = (similar.data ?? []).filter(a => a.type === "artist" && a.ratingKey !== id);

    return (
        <>
            <Header item={item} round eyebrow="Artist"
                    facts={[item.Country?.map(c => c.tag).join(", "), albums && count(albums.length, "album")].filter(Boolean).join(" · ")}>
                <div className="mt-6 flex flex-col gap-4">
                    <Summary text={item.summary}/>
                    <Tags item={item} kind="artist"/>
                </div>
            </Header>
            <div className="px-4 md:px-12 lg:px-16 flex flex-col gap-10">
                {tracks.length > 0 && (
                    <section>
                        <h2 className="text-xl font-semibold mb-3">Popular</h2>
                        <div className="max-w-4xl">
                            {tracks.slice(0, more ? tracks.length : 5).map((t, i) => (
                                <TrackRow key={t.ratingKey} track={t} number={i + 1} cover album artist={false} onPlay={() => music.play(tracks, i)}/>
                            ))}
                        </div>
                        {tracks.length > 5 && <Button size="sm" radius="full" variant="light" className="mt-2 text-default-500" onPress={() => setMore(!more)}>{more ? "Show less" : "Show more"}</Button>}
                    </section>
                )}
                <section>
                    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 mb-4">
                        <h2 className="text-xl font-semibold">Discography</h2>
                        {kinds.length > 1 && (
                            <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
                                {[null, ...kinds].map(k => (
                                    <Button key={k ?? "all"} size="sm" radius="full" variant={k === kind ? "solid" : "flat"} color={k === kind ? "primary" : "default"} aria-pressed={k === kind} onPress={() => setOnly(k)}>
                                        {k ?? "All"}
                                    </Button>
                                ))}
                            </div>
                        )}
                    </div>
                    {isLoading ? <Spinner/> : isError ? (
                        <p className="text-sm text-default-500">The albums didn't load. <button type="button" className="text-primary" onClick={() => void refetch()}>Try again</button></p>
                    ) : !newest.length ? <p className="text-sm text-default-500">Plex has no albums by this artist.</p> : (
                        <div><div className="grid-posters">{newest.filter(a => !kind || release(a) === kind).map(a => <MusicCard key={a.ratingKey} item={a} byYear/>)}</div></div>
                    )}
                </section>
                {others.length > 0 && (
                    <div className="-mx-4 md:-mx-12 lg:-mx-16">
                        <ContentRow title="Similar artists" itemWidth={176}>
                            {others.map(a => <MusicCard key={a.ratingKey} item={a} width={160}/>)}
                        </ContentRow>
                    </div>
                )}
            </div>
        </>
    );
}

/* Album ─────────────────────────────────────────────────────────────────── */

function Album({item}: { item: PlexMediaItem }) {
    const {data: tracks, isLoading, isError, refetch} = useChildren(item.ratingKey);
    const {data: siblings} = useChildren(item.parentRatingKey ?? "");
    const [params] = useSearchParams();
    const wanted = params.get("track");
    const list = tracks ?? [];
    const discs = [...new Set(list.map(t => t.parentIndex ?? 1))];
    const others = (siblings ?? []).filter(a => a.type === "album" && a.ratingKey !== item.ratingKey);
    const total = list.reduce((sum, t) => sum + (t.duration || 0), 0);
    const format = [...item.Subformat ?? [], ...item.Format ?? []].map(t => t.tag);
    const released = item.originallyAvailableAt && new Date(`${item.originallyAvailableAt}T00:00:00`).toLocaleDateString(undefined, {year: "numeric", month: "long", day: "numeric"});
    return (
        <>
            <Header item={item} eyebrow={format.length ? format.join(" · ") : "Album"}
                    facts={(
                        <>
                            {item.parentRatingKey ? <Link to={`/detail/${item.parentRatingKey}`} className="font-semibold text-foreground hover:underline">{item.parentTitle}</Link> : item.parentTitle}
                            {[item.year || null, tracks && count(list.length, "track"), total > 0 && formatDuration(total)].filter(Boolean).map(f => ` · ${f}`).join("")}
                        </>
                    )}>
                {(item.summary || item.Genre?.length) && (
                    <div className="mt-6 flex flex-col gap-4">
                        <Summary text={item.summary}/>
                        <Tags item={item} kind="album"/>
                    </div>
                )}
            </Header>
            <div className="px-4 md:px-12 lg:px-16 flex flex-col gap-10">
                <section aria-label="Tracks">
                    {isLoading ? <Spinner/> : isError ? (
                        <p className="text-sm text-default-500">The tracks didn't load. <button type="button" className="text-primary" onClick={() => void refetch()}>Try again</button></p>
                    ) : discs.map(disc => (
                        <div key={disc} className="mb-4">
                            {discs.length > 1 && (
                                <h2 className="flex items-center gap-2 h-10 px-2 text-sm font-semibold text-default-600"><Icon icon="mdi:disc" width="18"/>Disc {disc}</h2>
                            )}
                            {list.map((t, i) => (t.parentIndex ?? 1) === disc && (
                                <TrackRow key={t.ratingKey} track={t} number={t.index ?? i + 1} artist={!!t.originalTitle && t.originalTitle !== item.parentTitle}
                                          highlight={t.ratingKey === wanted} onPlay={() => music.play(list, i)}/>
                            ))}
                        </div>
                    ))}
                    <div className="mt-6 px-2 text-xs text-default-500 flex flex-col gap-1">
                        {released && <p>Released {released}</p>}
                        {item.studio && <p>Label: {item.studio}</p>}
                    </div>
                </section>
                {others.length > 0 && (
                    <div className="-mx-4 md:-mx-12 lg:-mx-16">
                        <ContentRow title={`More by ${item.parentTitle}`} itemWidth={196}>
                            {others.map(a => <MusicCard key={a.ratingKey} item={a} width={180} byYear/>)}
                        </ContentRow>
                    </div>
                )}
            </div>
        </>
    );
}

/** The page of an artist or album. A track opens its album. */
export default function Music({item}: { item: PlexMediaItem }) {
    if (item.type === "track") return item.parentRatingKey ? <Navigate to={musicPath(item)} replace/> : <p className="text-center text-default-400 py-12">This track has no album</p>;
    return <div className="pb-12">{item.type === "artist" ? <Artist key={item.ratingKey} item={item}/> : <Album key={item.ratingKey} item={item}/>}</div>;
}
