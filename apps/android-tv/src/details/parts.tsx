// The pieces a details page (Plex, TMDB, a season) is made of below its
// header: grids of season posters and of 16:9 episode cards (CardGrid),
// season chips over a row of episodes (a TMDB show), cast and crew
// shelves, extras, fact cards for the Details tab, and reviews. Everything
// here is a focus stop, so the page (which scrolls to what is focused) can
// show all of it with the D-pad.
import {type ReactNode, useState} from "react";
import {Text, useWindowDimensions, View} from "react-native";
import {useRouter} from "expo-router";
import type {OnlineExtra, PlexExtra, PlexMediaItem, PlexReview, PlexRole, PlexTag, TmdbCastMember, TmdbCrewMember, TmdbEpisode} from "@playarr/core";
import {colors, radius, tv, tvFocus} from "@playarr/theme";
import {Button, Dialog, Focusable, LandscapeCard, PosterCard, Skeleton} from "@playarr/ui-native";
import {art, formatDuration, isWatched, localDate, progressOf, tmdbArt, useEpisodesLayout} from "@playarr/app-native";
import {textStyle} from "../Page";
import {FocusGuide, FocusRow} from "../tv";
import {useMenuTarget} from "../menu";
import {cardWidth, CastCard, Shelf, SideScroll, useTvNav} from "../ui";
import {openTrailer, playExtra} from "../trailer/open";

/** A day as "Mar 4, 2024". */
export const longDate = (d: Date | null | undefined) =>
    d ? d.toLocaleDateString(undefined, {year: "numeric", month: "short", day: "numeric"}) : undefined;

/** Plex's "YYYY-MM-DD" as "Mar 4, 2024". */
export const plexDate = (date: string | undefined) => longDate(localDate(date));

/** "3 episodes", "1 episode". */
export const episodeCount = (n: number) => `${n} episode${n === 1 ? "" : "s"}`;

/** Columns in a grid of season posters and of episode cards, inside the safe edges: few enough to read from the couch. */
export const SEASON_COLUMNS = 5;
export const EPISODE_COLUMNS = 3;

/**
 * Cards in rows inside the safe edges, `columns` across, for a list short
 * enough to draw whole (a show's seasons, a season's episodes) inside a
 * scrolling Page, which scrolls to the focused card. Coming into the grid
 * lands on `initialKey`'s card the first time (the season or episode Play
 * is on), then on the card last focused there. The last row's empty places
 * lead back to its last card, so Right from it stays put rather than
 * Android jumping up to the row above; Left from the first column and Right
 * from a row's end are held in the grid (trapFocusLeft/Right), so they go
 * nowhere rather than to whatever Android finds further left or right on
 * the page (a tab, a button lower down).
 */
export function CardGrid<T>({title, items, keyOf, renderItem, columns, aspect, loading, empty, initialKey}: {
    title?: string;
    items: T[] | undefined;
    keyOf: (item: T) => string;
    /** A card at `width` (give it to the card's `width`). */
    renderItem: (item: T, width: number) => ReactNode;
    columns: number;
    /** A card's picture, height over width, for the loading placeholders. */
    aspect: number;
    loading?: boolean;
    /** Said when there are none; without it an empty grid is left out. */
    empty?: string;
    /** The card focus first goes to when it comes into the grid. */
    initialKey?: string;
}) {
    const {width: screen} = useWindowDimensions();
    const width = cardWidth(screen - 2 * tv.safe.horizontal, columns);
    // State setters as refs: stable, so a draw doesn't detach and attach them again
    const [last, setLast] = useState<object | null>(null);
    const [initial, setInitial] = useState<object | null>(null);
    const [entered, setEntered] = useState(false);
    const heading = title ? <SubHeading>{title}</SubHeading> : null;
    if (loading && !items?.length) {
        return (
            <View style={{gap: tv.gap.title}}>
                {heading}
                <View className="flex-row" style={{gap: tv.gap.card, paddingHorizontal: tv.safe.horizontal, paddingVertical: tv.rowPadding}}>
                    {Array.from({length: columns}, (_, i) => <Skeleton key={i} width={width - 6} height={Math.round((width - 6) * aspect)} rounded={radius.large}/>)}
                </View>
            </View>
        );
    }
    if (!items?.length) return empty ? <View style={{gap: tv.gap.title}}>{heading}<Nothing text={empty}/></View> : null;
    const rows: T[][] = [];
    for (let i = 0; i < items.length; i += columns) rows.push(items.slice(i, i + columns));
    const lastKey = keyOf(items[items.length - 1]);
    const gap = columns - rows[rows.length - 1].length;
    return (
        <View style={{gap: tv.gap.title}}>
            {heading}
            {/* One focus guide per row, never one around the whole grid: when focus
                enters a guide taller than the screen, Android first scrolls the
                guide's top to the screen's top, and the page then scrolls back to
                the focused card, so moving Down into the grid panned far down and
                back up. A row is short, so its guide never does that. Each row
                keeps Left and Right inside it, and the first takes focus to the
                card to come back to (initialKey) until the grid has been entered */}
            <View onFocusCapture={() => entered || setEntered(true)} style={{paddingHorizontal: tv.safe.horizontal, paddingVertical: 8, gap: 12}}>
                {rows.map((row, r) => (
                    <FocusGuide key={keyOf(row[0])} trapFocusLeft trapFocusRight destinations={r === 0 && !entered && initial ? [initial] : []}
                                style={{flexDirection: "row", gap: tv.gap.card}}>
                        {row.map(item => {
                            const key = keyOf(item);
                            let card = renderItem(item, width);
                            if (key === initialKey) card = <View collapsable={false} ref={setInitial}>{card}</View>;
                            if (key === lastKey) card = <View collapsable={false} ref={setLast}>{card}</View>;
                            return <View key={key} style={{width}}>{card}</View>;
                        })}
                        {r === rows.length - 1 && gap ? <FocusGuide style={{flex: 1, alignSelf: "stretch"}} destinations={last ? [last] : []}/> : null}
                    </FocusGuide>
                ))}
            </View>
        </View>
    );
}

/**
 * A season's episodes as this TV shows them (This TV › Appearance): a grid
 * of cards (the default), or one row that scrolls sideways. A card gets its width.
 */
export function EpisodesView<T>({title, items, keyOf, renderItem, loading, empty, initialKey, onSeeAll}: {
    title: string;
    items: T[] | undefined;
    keyOf: (item: T) => string;
    renderItem: (item: T, width: number) => ReactNode;
    loading?: boolean;
    empty?: string;
    /** The card focus first goes to in the grid (the next episode). */
    initialKey?: string;
    /** A See all at the row's end (the season's page), in the row layout. */
    onSeeAll?: () => void;
}) {
    const [layout] = useEpisodesLayout();
    if (layout === "row") {
        return <Shelf title={title} kind="landscape" items={items} keyOf={keyOf} loading={loading} empty={empty} onSeeAll={onSeeAll}
                      renderItem={item => renderItem(item, tv.card.landscape)}/>;
    }
    return <CardGrid title={title} items={items} keyOf={keyOf} columns={EPISODE_COLUMNS} aspect={9 / 16} loading={loading} empty={empty}
                     initialKey={initialKey} renderItem={renderItem}/>;
}

/** A Plex season as a poster: its artwork, "Season 2", how many episodes, and how far you are. OK opens its page. */
export function SeasonPoster({season, width, fallback}: {
    season: PlexMediaItem;
    width: number;
    /** The show's poster, for a season without its own. */
    fallback?: string;
}) {
    const nav = useTvNav();
    const menu = useMenuTarget({kind: "plex", item: season});
    const total = season.leafCount ?? 0;
    const seen = Math.min(total, (season as PlexMediaItem & { viewedLeafCount?: number }).viewedLeafCount ?? 0);
    const watched = isWatched(season);
    return (
        <PosterCard width={width} title={season.title} subtitle={total ? episodeCount(total) : undefined}
                    detail={watched ? "Watched" : seen ? `${total - seen} unwatched` : undefined}
                    image={art(season.thumb || fallback)} progress={!watched && seen && total ? seen / total : undefined} watched={watched}
                    onPress={() => nav.item({ratingKey: season.ratingKey, type: "season", title: season.title})} {...menu}/>
    );
}

/** A Plex episode in a grid or row: its still, "E4 · Title", length and air date, progress. Opens its page. */
export function EpisodeTile({episode, width = tv.card.landscape, onPress}: { episode: PlexMediaItem; width?: number; onPress?: () => void }) {
    const nav = useTvNav();
    const menu = useMenuTarget({kind: "plex", item: episode});
    return (
        <LandscapeCard width={width} title={episode.index !== undefined ? `E${episode.index} · ${episode.title}` : episode.title}
                       subtitle={[formatDuration(episode.duration), plexDate(episode.originallyAvailableAt)].filter(Boolean).join("  ·  ") || undefined}
                       image={art(episode.thumb, 528, 297)} progress={progressOf(episode)} watched={!!episode.viewCount && !episode.viewOffset}
                       onPress={onPress ?? (() => nav.item(episode))} {...menu}/>
    );
}

/** A TMDB episode (a title or season not in Plex): its still and air date, dimmed until it airs. OK shows its summary. */
export function TmdbEpisodeTile({episode, width = tv.card.landscape, onPress}: { episode: TmdbEpisode; width?: number; onPress: () => void }) {
    const aired = localDate(episode.air_date);
    const coming = !aired || aired > new Date();
    return (
        <LandscapeCard width={width} title={`E${episode.episode_number} · ${episode.name}`}
                       subtitle={[longDate(aired), episode.runtime ? `${episode.runtime} min` : undefined].filter(Boolean).join("  ·  ") || undefined}
                       detail={coming ? "Coming soon" : undefined}
                       image={tmdbArt(episode.still_path, "w780")} onPress={onPress}/>
    );
}

/** A dialog with an episode's (or any) summary, for cards whose OK has nowhere else to go. */
export function SummaryDialog({title, meta, text, onClose}: { title?: string; meta?: string; text?: string; onClose: () => void }) {
    return (
        <Dialog isOpen={!!title} onClose={onClose} title={title ?? ""} message={meta}>
            <Text className="text-default-600" style={textStyle("body")}>{text || "No summary yet."}</Text>
        </Dialog>
    );
}

export interface ChipOption {
    key: string;
    label: string;
    /** A season Plex doesn't have: drawn faded, with a download mark. */
    missing?: boolean;
}

/**
 * A row of season chips; OK chooses one (moving across them doesn't, so
 * coming down onto the row never changes the season shown). It scrolls
 * sideways when a show has many seasons.
 */
export function SeasonChips({options, selected, onSelect}: { options: ChipOption[]; selected?: string; onSelect: (key: string) => void }) {
    // Coming down onto the row lands on the season shown, not on Season 1
    const [current, setCurrent] = useState<object | null>(null);
    if (options.length < 2) return null;
    return (
        <FocusGuide autoFocus destinations={current ? [current] : undefined}>
            <SideScroll contentStyle={{gap: 10, paddingHorizontal: tv.safe.horizontal, paddingVertical: 10}}>
                {options.map(o => (
                    <View key={o.key} collapsable={false} ref={o.key === selected ? setCurrent : undefined}>
                        <Button pill size="lg" variant={o.key === selected ? "solid" : o.missing ? "light" : "flat"} color={o.key === selected ? "primary" : "default"}
                                icon={o.missing ? "mdi:cloud-download-outline" : undefined}
                                accessibilityLabel={o.missing ? `${o.label}, not in Plex` : undefined}
                                onPress={() => o.key !== selected && onSelect(o.key)}>{o.label}</Button>
                    </View>
                ))}
            </SideScroll>
        </FocusGuide>
    );
}

/** A Plex title's cast and crew; a face opens the person, found on TMDB by name with this title to tell namesakes apart. */
export function PlexPeople({roles, directors, writers, producers, context}: {
    roles?: PlexRole[];
    directors?: PlexTag[];
    writers?: PlexTag[];
    producers?: PlexTag[];
    /** The TMDB title the credits belong to. */
    context?: { tmdb?: number; type: "movie" | "tv" };
}) {
    const nav = useTvNav();
    const from = context?.tmdb ? {tmdb: String(context.tmdb), type: context.type} : undefined;
    const crew = [
        ...(directors ?? []).map(t => ({name: t.tag, job: "Director"})),
        ...(writers ?? []).map(t => ({name: t.tag, job: "Writer"})),
        ...(producers ?? []).map(t => ({name: t.tag, job: "Producer"})),
    ];
    const cast = roles?.slice(0, 40) ?? [];
    if (!cast.length && !crew.length) return <Nothing text="Plex has no cast or crew for this title."/>;
    return (
        <View style={{gap: tv.gap.row}}>
            <Shelf title="Cast" kind="person" items={cast} keyOf={r => `${r.id}-${r.tag}-${r.role}`}
                   renderItem={r => <CastCard name={r.tag} role={r.role} image={art(r.thumb, 224, 224)} onPress={() => nav.personLookup(r.tag, from)}/>}/>
            <Shelf title="Crew" kind="person" items={crew} keyOf={c => `${c.job}-${c.name}`}
                   renderItem={c => <CastCard name={c.name} role={c.job} onPress={() => nav.personLookup(c.name, from)}/>}/>
        </View>
    );
}

/** The crew worth naming from TMDB's credits: who made it, wrote it and produced it. */
const CREW_JOBS = ["Director", "Creator", "Screenplay", "Writer", "Novel", "Story", "Executive Producer", "Producer", "Original Music Composer", "Director of Photography"];

/** A TMDB title's cast and crew, each opening their TMDB person page. */
export function TmdbPeople({cast, crew}: { cast: TmdbCastMember[]; crew: TmdbCrewMember[] }) {
    const people = [...crew].filter(c => CREW_JOBS.includes(c.job)).sort((a, b) => CREW_JOBS.indexOf(a.job) - CREW_JOBS.indexOf(b.job));
    // One card a person, with every job they had
    const merged = new Map<number, TmdbCrewMember & { jobs: string[] }>();
    for (const c of people) {
        const seen = merged.get(c.id);
        if (seen) seen.jobs.push(c.job);
        else merged.set(c.id, {...c, jobs: [c.job]});
    }
    const shown = cast.slice(0, 40);
    if (!shown.length && !merged.size) return <Nothing text="TMDB has no cast or crew for this title."/>;
    return (
        <View style={{gap: tv.gap.row}}>
            <Shelf title="Cast" kind="person" items={shown} keyOf={c => `${c.id}-${c.order}`}
                   renderItem={c => <CastCard name={c.name} role={c.character} image={c.profile_path ?? undefined} tmdbId={c.id}/>}/>
            <Shelf title="Crew" kind="person" items={[...merged.values()].slice(0, 20)} keyOf={c => String(c.id)}
                   renderItem={c => <CastCard name={c.name} role={c.jobs.join(", ")} image={c.profile_path ?? undefined} tmdbId={c.id}/>}/>
        </View>
    );
}

/** Plex's extra kinds in the order they are shown (the web's ExtrasRow). */
const EXTRA_KINDS: [subtype: string, label: string][] = [
    ["trailer", "Trailer"],
    ["behindTheScenes", "Behind the scenes"],
    ["featurette", "Featurette"],
    ["interview", "Interview"],
    ["deletedScene", "Deleted scene"],
    ["sceneOrSample", "Scene"],
    ["short", "Short"],
    ["musicVideo", "Music video"],
];
const EXTRA_LABEL = new Map(EXTRA_KINDS);
const extraRank = (e: PlexExtra) => {
    const at = EXTRA_KINDS.findIndex(([k]) => k === e.subtype);
    return at < 0 ? EXTRA_KINDS.length : at;
};

/** A Plex title's trailers, featurettes and scenes; OK plays one full screen (no progress kept). */
export function PlexExtras({extras}: { extras: PlexExtra[] }) {
    const router = useRouter();
    const sorted = [...extras].sort((a, b) => extraRank(a) - extraRank(b));
    return (
        <Shelf title="Extras" kind="landscape" items={sorted} keyOf={e => e.ratingKey}
               renderItem={e => (
                   <LandscapeCard width={tv.card.landscape} title={e.title} playMark
                                  subtitle={[EXTRA_LABEL.get(e.subtype) ?? "Extra", formatDuration(e.duration)].filter(Boolean).join("  ·  ")}
                                  image={art(e.thumb, 528, 297)} onPress={() => playExtra(router, e.ratingKey, e.title, EXTRA_LABEL.get(e.subtype) ?? "Extra")}/>
               )}/>
    );
}

/**
 * Plex's online trailers and clips for a title (useOnlineExtras), trailers
 * first; OK plays one full screen through the server. TMDB's YouTube videos
 * aren't offered: YouTube cuts the server's stream off after a minute.
 */
export function OnlineExtras({extras, loading}: { extras: OnlineExtra[] | undefined; loading?: boolean }) {
    const router = useRouter();
    if (!loading && !extras?.length) return <Nothing text="Plex has no trailers or clips for this title."/>;
    return (
        <Shelf title="Trailers & clips" kind="landscape" loading={loading} items={extras} keyOf={e => e.key}
               renderItem={e => {
                   const label = EXTRA_LABEL.get(e.subtype) ?? "Extra";
                   return (
                       <LandscapeCard width={tv.card.landscape} title={e.title} playMark
                                      subtitle={[label, formatDuration(e.duration ?? undefined)].filter(Boolean).join("  ·  ")}
                                      image={e.thumb ? {uri: e.thumb} : undefined} onPress={() => openTrailer(router, {title: e.title, onlineKey: e.key, label})}/>
                   );
               }}/>
    );
}

export interface Fact {
    label: string;
    value?: string | null;
}

/**
 * A card of facts in the Details tab (About, Credits, Media). Each card is
 * one focus stop, so the D-pad can reach (and the page scroll to) all of
 * them; it does nothing when pressed.
 */
export function FactCard({title, facts}: { title: string; facts: Fact[] }) {
    const shown = facts.filter((f): f is { label: string; value: string } => !!f.value);
    if (!shown.length) return null;
    return (
        <Focusable rounded={radius.large} scale={BIG_LIFT} accessibilityLabel={`${title}: ${shown.map(f => `${f.label} ${f.value}`).join(", ")}`}>
            {({focused}) => (
                <View className="rounded-large p-4 gap-3" style={{width: FACT_WIDTH, backgroundColor: focused ? colors.content2 : colors.content1}}>
                    <Text className="text-foreground font-semibold" style={textStyle("h2")}>{title}</Text>
                    {shown.map(f => (
                        <View key={f.label} className="gap-0.5">
                            <Text className="text-default-500" style={textStyle("meta")}>{f.label}</Text>
                            <Text className="text-foreground" style={textStyle("body")} numberOfLines={3}>{f.value}</Text>
                        </View>
                    ))}
                </View>
            )}
        </Focusable>
    );
}

/** How much a tall card grows when focused: at the usual scale its ring would reach past the page's room for it, and be cut off. */
const BIG_LIFT = 1.02;

/** A fact card's width: three fit inside the safe margins of a 960 dp wide screen. */
const FACT_WIDTH = 272;

/** The Details tab's cards in a row, with focus memory; it scrolls sideways if there are more than fit. */
export function FactRow({children}: { children: ReactNode }) {
    return (
        <FocusRow>
            <SideScroll contentStyle={{alignItems: "flex-start", gap: tv.gap.card, paddingHorizontal: tv.safe.horizontal - 3, paddingVertical: 8}}>
                {children}
            </SideScroll>
        </FocusRow>
    );
}

/** The whole summary, which the header cuts at three lines: the start of it on a card, all of it in a dialog on OK. */
export function Synopsis({title, text, tagline}: { title: string; text?: string; tagline?: string }) {
    const [open, setOpen] = useState(false);
    if (!text) return null;
    return (
        <View style={{paddingHorizontal: tv.safe.horizontal - 3, paddingVertical: 8}}>
            {/* As wide as the card, so the ring hugs it rather than the whole row */}
            <Focusable rounded={radius.large} scale={BIG_LIFT} onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel={`Summary: ${text}`}
                       style={{alignSelf: "flex-start", maxWidth: 3 * FACT_WIDTH + 2 * tv.gap.card + 2 * tvFocus.ringWidth}}>
                {({focused}) => (
                    <View className="rounded-large p-4 gap-2" style={{backgroundColor: focused ? colors.content2 : colors.content1}}>
                        <Text className="text-foreground font-semibold" style={textStyle("h2")}>Summary</Text>
                        {tagline ? <Text className="text-default-500 italic" style={textStyle("meta")} numberOfLines={1}>{tagline}</Text> : null}
                        <Text className="text-default-600" style={textStyle("body")} numberOfLines={4}>{text}</Text>
                    </View>
                )}
            </Focusable>
            <SummaryDialog title={open ? title : undefined} meta={tagline} text={text} onClose={() => setOpen(false)}/>
        </View>
    );
}

/** A row's heading inside a tab. */
export function SubHeading({children}: { children: string }) {
    return <Text className="text-foreground font-bold" style={[textStyle("h2"), {paddingHorizontal: tv.safe.horizontal}]}>{children}</Text>;
}

/** Ratings and reviews (Plex's critics), each card opening the whole review. */
export function Reviews({reviews}: { reviews: PlexReview[] }) {
    const [open, setOpen] = useState<PlexReview | null>(null);
    if (!reviews.length) return null;
    return (
        <View>
            <Shelf title="Ratings & reviews" items={reviews} keyOf={r => `${r.id}-${r.tag}`}
                   renderItem={r => (
                       <Focusable rounded={radius.large} onPress={() => setOpen(r)} accessibilityRole="button" accessibilityLabel={`Review by ${r.tag}`}>
                           {({focused}) => (
                               <View className="rounded-large p-4 gap-2" style={{width: 320, height: 176, backgroundColor: focused ? colors.content2 : colors.content1}}>
                                   <Text className="text-foreground font-semibold" style={textStyle("body")} numberOfLines={1}>{r.tag}</Text>
                                   {r.source ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{r.source}</Text> : null}
                                   <Text className="text-default-600" style={textStyle("meta")} numberOfLines={4}>{r.text}</Text>
                               </View>
                           )}
                       </Focusable>
                   )}/>
            <SummaryDialog title={open ? `${open.tag}${open.source ? ` · ${open.source}` : ""}` : undefined} text={open?.text} onClose={() => setOpen(null)}/>
        </View>
    );
}

/** What a tab says when it has nothing; a focus stop, so Down from the tabs still goes somewhere. */
export function Nothing({text}: { text: string }) {
    return (
        <View style={{paddingHorizontal: tv.safe.horizontal - 3, paddingVertical: 8}}>
            <Focusable rounded={radius.large} accessibilityLabel={text}>
                {({focused}) => (
                    <View className="rounded-large px-4 py-3 self-start" style={{backgroundColor: focused ? colors.content2 : colors.content1}}>
                        <Text className="text-default-500" style={textStyle("body")}>{text}</Text>
                    </View>
                )}
            </Focusable>
        </View>
    );
}
