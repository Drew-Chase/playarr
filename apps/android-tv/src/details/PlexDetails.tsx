// A Plex title's page on the TV: a movie, a show or an episode (a season
// has its own page, SeasonPage). The header (backdrop on the right; title or
// logo, facts, badges and summary on the left; Resume "S2 · E4" or Play,
// Restart, then Trailer, Watchlist, Watch together, Mark watched and More),
// then a tab strip that switches as focus moves along it: Seasons (a show's
// seasons as a grid of posters, each opening its page; a show with one
// season shows its episodes) or Episodes (an episode's season, as a grid of
// 16:9 cards), Cast & crew, Extras, Related and Details. The data is the
// phone's (usePlexDetails); the web's detail page shows the same things. As
// on the web: the trailer and extras play full screen (src/trailer), the
// theme song plays quietly while the page is on screen, you can rate the
// title and, when it has several files, choose the version Play starts
// (headerExtras.tsx), and a show's Seasons grid ends with the seasons Plex
// lacks, each opening a page with a way to get it (MissingSeason.tsx).
import {useEffect, useMemo, useState} from "react";
import {View} from "react-native";
import {useRouter} from "expo-router";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {extractTmdbId, plexApi, type PlexMedia, type PlexMediaItem, resolutionLabel, useChildren, useLibraryCollections, useOnlineExtras, useTmdbTvDetail} from "@playarr/core";
import {tv} from "@playarr/theme";
import {Button, toast} from "@playarr/ui-native";
import {art, clock, formatBytes, formatDuration, metaParts, type MissingSeason as MissingSeasonInfo, progressOf, useMissingSeasons, usePlexDetails, useSeasonsLayout} from "@playarr/app-native";
import {Page} from "../Page";
import {useItemMenu} from "../menu";
import {usePartyAction} from "../party/usePartyAction";
import {FocusRow} from "../tv";
import {openTrailer} from "../trailer/open";
import {DetailsHeader, Failed, type HeaderAction, type HeaderBadge, PlexPoster, Shelf, TabStrip, tvItemHref, useTvNav} from "../ui";
import {useRatingAction, useThemeMusicAction, useVersionAction} from "./headerExtras";
import {missingSeasonHref, MissingSeasonPoster} from "./MissingSeason";
import {
    CardGrid, type ChipOption, episodeCount, EpisodesView, EpisodeTile, FactCard, FactRow, Nothing, OnlineExtras, plexDate, PlexExtras, PlexPeople, Reviews,
    SEASON_COLUMNS, SeasonChips, SeasonPoster, SubHeading, Synopsis,
} from "./parts";

/** "4K", "1080p"… as Plex names a version's picture (its height alone calls a wide 1920 x 800 film 720p). */
export function resolutionOf(media: PlexMedia | undefined): string | undefined {
    return (media && resolutionLabel(media)) || undefined;
}

/** "5.1", "Stereo"… */
const channelsOf = (n: number | undefined) => !n ? undefined : n === 1 ? "Mono" : n === 2 ? "Stereo" : `${n - 1}.1`;

/** The chips under a title: its edition, picture and sound (of the version Play starts), and whether it's watched. */
function badgesOf(item: PlexMediaItem, watched: boolean, media: PlexMedia | undefined): HeaderBadge[] {
    const badges: HeaderBadge[] = [];
    if (item.editionTitle) badges.push({label: item.editionTitle, icon: "mdi:movie-star-outline", color: "primary"});
    const resolution = resolutionOf(media);
    if (resolution) badges.push({label: resolution, icon: "mdi:high-definition"});
    const channels = channelsOf(media?.audioChannels);
    if (channels) badges.push({label: channels, icon: "mdi:surround-sound"});
    if ((item.Media?.length ?? 0) > 1) badges.push({label: `${item.Media!.length} versions`, icon: "mdi:layers-outline"});
    if (watched) badges.push({label: "Watched", icon: "mdi:check", color: "success"});
    return badges;
}

/** A season's episodes as this TV lays them out (a grid or a row), starting on `initialKey` (the next episode, or the one whose page this is). */
function SeasonEpisodes({seasonKey, title, initialKey, onEpisode, onSeeAll}: {
    seasonKey: string;
    title: string;
    initialKey?: string;
    /** A See all at the end of a row of episodes (the season's page). */
    onSeeAll?: () => void;
    /** Instead of pushing the episode's page (an episode's page replaces itself). */
    onEpisode?: (episode: PlexMediaItem) => void;
}) {
    const {data: episodes, isLoading} = useChildren(seasonKey);
    return (
        <EpisodesView title={episodes?.length ? `${title}  ·  ${episodeCount(episodes.length)}` : title} items={episodes} keyOf={e => e.ratingKey}
                      loading={isLoading} empty="No episodes in this season." initialKey={initialKey} onSeeAll={onSeeAll}
                      renderItem={(e, width) => <EpisodeTile episode={e} width={width} onPress={onEpisode ? () => onEpisode(e) : undefined}/>}/>
    );
}

type SeasonEntry = { kind: "plex"; season: PlexMediaItem } | { kind: "missing"; season: MissingSeasonInfo };

/**
 * A show's seasons as a grid of posters (the web's SeasonsGrid), with the
 * seasons Plex lacks as their own cards after them; OK opens a season's
 * page. Coming into the grid lands on the season of the episode Play
 * plays. A show with one season and none missing shows its episodes
 * instead, as the web does.
 */
function Seasons({show, seasons, loading, missing, initialSeason, initialEpisode}: {
    show: PlexMediaItem;
    seasons: PlexMediaItem[] | undefined;
    loading: boolean;
    missing: MissingSeasonInfo[];
    initialSeason?: string;
    /** The episode Play plays, for a show of one season. */
    initialEpisode?: string;
}) {
    const [layout] = useSeasonsLayout();
    const router = useRouter();
    const nav = useTvNav();
    // The season shown under the chips, in the chips layout
    const [chosen, setChosen] = useState<string>();
    if (!loading && !seasons?.length && !missing.length) return <Nothing text="Plex has no episodes of this show yet."/>;
    // One season: its episodes, once it's known no season is missing (until then the placeholders,
    // so the grid doesn't swap from episodes to seasons under the D-pad)
    const single = seasons?.length === 1 && !missing.length;
    if (single && !loading) return <SeasonEpisodes seasonKey={seasons[0].ratingKey} title={seasons[0].title} initialKey={initialEpisode}/>;
    if (layout === "chips") {
        // A row of season chips over the chosen season's episodes (Play's season first); a missing
        // season's chip opens its page, and See all at the end of a row of episodes the season's
        const season = seasons?.find(s => s.ratingKey === (chosen ?? initialSeason)) ?? seasons?.[0];
        const options: ChipOption[] = [
            ...(seasons ?? []).map(s => ({key: s.ratingKey, label: s.title})),
            ...missing.map(m => ({key: `missing-${m.number}`, label: m.name, missing: true})),
        ];
        const pick = (key: string) => {
            const lacking = missing.find(m => `missing-${m.number}` === key);
            if (lacking) router.push(missingSeasonHref(show.ratingKey, lacking));
            else setChosen(key);
        };
        return (
            <View style={{gap: 8}}>
                <SeasonChips options={options} selected={season?.ratingKey} onSelect={pick}/>
                {season ? (
                    <SeasonEpisodes key={season.ratingKey} seasonKey={season.ratingKey} title={season.title}
                                    initialKey={season.ratingKey === initialSeason ? initialEpisode : undefined}
                                    onSeeAll={() => nav.item({ratingKey: season.ratingKey, type: "season", title: season.title})}/>
                ) : null}
            </View>
        );
    }
    const entries: SeasonEntry[] = single ? [] : [
        ...(seasons ?? []).map(s => ({kind: "plex" as const, season: s})),
        ...missing.map(m => ({kind: "missing" as const, season: m})),
    ];
    const keyOf = (e: SeasonEntry) => e.kind === "plex" ? e.season.ratingKey : `missing-${e.season.number}`;
    return (
        <CardGrid title="Seasons" items={entries} keyOf={keyOf}
                  columns={SEASON_COLUMNS} aspect={1.5} loading={loading} initialKey={initialSeason}
                  renderItem={(e, width) => e.kind === "plex"
                      ? <SeasonPoster season={e.season} width={width} fallback={show.thumb}/>
                      : <MissingSeasonPoster showKey={show.ratingKey} season={e.season} width={width}/>}/>
    );
}

/** Titles like this one (Plex's related hubs). */
function Related({id}: { id: string }) {
    const {data, isLoading} = useQuery({
        queryKey: ["plex", "related", id],
        queryFn: () => plexApi.getRelated(id),
        enabled: !!id,
    });
    if (!isLoading && !data?.length) return <Nothing text="Plex has nothing related to this title."/>;
    return <Shelf title="More like this" loading={isLoading} items={data} keyOf={r => r.ratingKey} renderItem={r => <PlexPoster item={r}/>}/>;
}

/** The collections a movie or show is in, each opening its page when the library has it. */
function Collections({item}: { item: PlexMediaItem }) {
    const nav = useTvNav();
    const tags = item.Collection ?? [];
    const {data: collections} = useLibraryCollections(tags.length && item.librarySectionID ? String(item.librarySectionID) : "");
    const found = tags.map(t => collections?.find(c => c.title.toLowerCase() === t.tag.toLowerCase())).filter(c => !!c);
    if (!found.length) return null;
    return (
        <View style={{gap: 4}}>
            <SubHeading>Collections</SubHeading>
            <FocusRow trapRight style={{flexDirection: "row", flexWrap: "wrap", gap: 10, paddingHorizontal: tv.safe.horizontal - 3, paddingVertical: 8}}>
                {found.map(c => (
                    <Button key={c.ratingKey} pill variant="flat" icon="mdi:folder-multiple-image" onPress={() => nav.collection(c.ratingKey, c.title)}>{c.title}</Button>
                ))}
            </FocusRow>
        </View>
    );
}

/** Other editions of a movie (a director's cut, an extended one), each opening its own page, as the web lists them. */
function Editions({item}: { item: PlexMediaItem }) {
    const router = useRouter();
    const {data} = useQuery({
        queryKey: ["plex", "editions", item.ratingKey],
        queryFn: () => plexApi.getEditions(item.ratingKey),
        enabled: item.type === "movie",
        staleTime: 5 * 60_000,
    });
    // The same movie in two libraries isn't an edition
    if (!data?.length || (!item.editionTitle && !data.some(e => e.editionTitle))) return null;
    return (
        <View style={{gap: 4}}>
            <SubHeading>Other editions</SubHeading>
            <FocusRow trapRight style={{flexDirection: "row", flexWrap: "wrap", gap: 10, paddingHorizontal: tv.safe.horizontal - 3, paddingVertical: 8}}>
                {data.map(e => (
                    <Button key={e.ratingKey} pill variant="flat" icon="mdi:movie-star-outline"
                            onPress={() => router.replace(tvItemHref({ratingKey: e.ratingKey, title: e.title}))}>{e.editionTitle || "Standard edition"}</Button>
                ))}
            </FocusRow>
        </View>
    );
}

/** The Details tab: about the title, who made it, the file, its collections and reviews. */
function Details({item, media}: { item: PlexMediaItem; media: PlexMedia | undefined }) {
    const part = media?.Part?.[0];
    const audio = part?.Stream?.find(s => s.streamType === 2);
    const subtitles = part?.Stream?.filter(s => s.streamType === 3).length ?? 0;
    const tags = (list?: { tag: string }[]) => list?.length ? list.map(t => t.tag).join(", ") : undefined;
    return (
        <View style={{gap: tv.gap.row}}>
            <Synopsis title={item.title} text={item.summary} tagline={item.tagline}/>
            <FactRow>
                <FactCard title="About" facts={[
                    {label: item.type === "episode" ? "Aired" : "Released", value: plexDate(item.originallyAvailableAt) ?? (item.year ? String(item.year) : undefined)},
                    {label: "Rated", value: item.contentRating},
                    {label: "Rating", value: item.audienceRating ? `${item.audienceRating.toFixed(1)} / 10` : item.rating ? `${item.rating.toFixed(1)} / 10` : undefined},
                    {label: "Genres", value: tags(item.Genre)},
                    {label: "Studio", value: item.studio},
                    {label: "Country", value: tags(item.Country)},
                    {label: "Original title", value: item.originalTitle && item.originalTitle !== item.title ? item.originalTitle : undefined},
                ]}/>
                <FactCard title="Credits" facts={[
                    {label: "Directed by", value: tags(item.Director)},
                    {label: "Written by", value: tags(item.Writer)},
                    {label: "Produced by", value: tags(item.Producer?.slice(0, 4))},
                ]}/>
                <FactCard title="Media" facts={[
                    {label: "Video", value: media ? [resolutionOf(media), media.videoCodec?.toUpperCase(), media.videoProfile].filter(Boolean).join(" · ") : undefined},
                    {label: "Audio", value: audio?.displayTitle ?? media?.audioCodec?.toUpperCase()},
                    {label: "Subtitles", value: subtitles ? `${subtitles} track${subtitles === 1 ? "" : "s"}` : undefined},
                    {label: "File", value: media ? [media.container?.toUpperCase(), part?.size ? formatBytes(part.size) : undefined, formatDuration(media.duration)].filter(Boolean).join(" · ") : undefined},
                    {label: "Library", value: item.librarySectionTitle},
                ]}/>
            </FactRow>
            {item.type === "movie" ? <Editions item={item}/> : null}
            {item.type === "movie" || item.type === "show" ? <Collections item={item}/> : null}
            {item.Review?.length ? <Reviews reviews={item.Review}/> : null}
        </View>
    );
}

type TabKey = "episodes" | "cast" | "extras" | "related" | "details";

/** A movie's, show's or episode's page. */
export function PlexDetails({id}: { id: string }) {
    const router = useRouter();
    const nav = useTvNav();
    const menu = useItemMenu();
    const qc = useQueryClient();
    const {item, isLoading, error, target, resumeAt, watched, markWatched, canMarkWatched, watchlist, onDeck} = usePlexDetails(id);
    const partyAction = usePartyAction(target);
    const plexTrailer = item?.Extras?.Metadata?.find(e => e.subtype === "trailer");
    // Without a trailer in the library: Plex's online ones for the title (none, no Trailer button),
    // and its online clips for Extras when the library has no extras at all
    const libraryExtras = item?.Extras?.Metadata?.length ?? 0;
    const lookOnline = !!item && (item.type === "movie" || item.type === "show") && !plexTrailer;
    const online = useOnlineExtras(lookOnline ? extractTmdbId(item) : undefined, item?.type === "show" ? "tv" : "movie");
    const onlineTrailer = lookOnline ? online.data?.find(e => e.subtype === "trailer") : undefined;
    const onlineExtras = lookOnline && !libraryExtras ? online.data ?? [] : [];
    const [tab, setTab] = useState<TabKey>();
    const rating = useRatingAction(item);
    const version = useVersionAction(item);
    const themeAction = useThemeMusicAction(item);
    // A show's seasons, and those Plex lacks, for its Seasons tab
    const {data: seasons, isLoading: loadingSeasons} = useChildren(item?.type === "show" ? item.ratingKey : "");
    const missing = useMissingSeasons(item?.type === "show" ? item : undefined, seasons);
    // TMDB's seasons (the same query useMissingSeasons reads) decide which are missing: until they come,
    // a show of one season isn't known to have only one
    const tmdbShow = useTmdbTvDetail(missing.tmdbId ? String(missing.tmdbId) : undefined);
    const settling = !!missing.tmdbId && tmdbShow.isLoading;
    const oneSeason = seasons?.length === 1 && !missing.missing.length && !settling;

    // Seasons have their own page
    useEffect(() => {
        if (item?.type === "season") router.replace(tvItemHref(item));
    }, [item, router]);

    const tabs = useMemo(() => {
        if (!item) return [];
        const list: { key: TabKey; title: string }[] = [];
        if (item.type === "show") list.push({key: "episodes", title: oneSeason ? "Episodes" : "Seasons"});
        if (item.type === "episode") list.push({key: "episodes", title: "Episodes"});
        if (item.Role?.length || item.Director?.length || item.Writer?.length || item.type !== "episode") list.push({key: "cast", title: "Cast & crew"});
        if (item.Extras?.Metadata?.length || onlineExtras.length) list.push({key: "extras", title: "Extras"});
        if (item.type === "movie" || item.type === "show") list.push({key: "related", title: "Related"});
        list.push({key: "details", title: "Details"});
        return list;
    }, [item, onlineExtras.length, oneSeason]);
    const selected = tabs.find(t => t.key === tab)?.key ?? tabs[0]?.key;

    // A failed refetch (offline after a change) keeps the page it already shows
    if (error && !item) return <Page bleed><View style={{height: tv.safe.vertical * 3}}/><Failed title="Can't load this title" error={error} onRetry={() => void qc.invalidateQueries({queryKey: ["plex", "metadata", id]})}/></Page>;

    const episode = item?.type === "episode";
    const show = item?.type === "show";
    const playsEpisode = !!target && target.type === "episode" && target !== item;
    const code = target && target.type === "episode" ? `S${target.parentIndex} · E${target.index}` : "";
    // Play stays enabled while a show's next episode loads: a disabled button can't take the page's first focus
    // The chosen version only when Play plays this title itself (a show plays an episode)
    const play = (fromStart?: boolean) => target
        ? nav.play(target, {fromStart, version: target === item ? version.version : undefined})
        : toast("Nothing to play in this title yet");
    const trailer = () => {
        if (!item) return;
        if (plexTrailer) openTrailer(router, {title: item.title, plexKey: plexTrailer.ratingKey});
        else if (onlineTrailer) openTrailer(router, {title: item.title, onlineKey: onlineTrailer.key});
    };

    const actions: HeaderAction[] = !item ? [] : [
        {
            key: "play", icon: "mdi:play", onPress: () => play(),
            label: !target ? "Play" : resumeAt ? (playsEpisode ? `Resume ${code}` : `Resume from ${clock(resumeAt)}`) : playsEpisode ? `Play ${code}` : "Play",
        },
        ...resumeAt ? [{key: "restart", icon: "mdi:restart", label: "Restart", onPress: () => play(true)}] : [],
    ];
    const icons: HeaderAction[] = !item ? [] : [
        ...version.action ? [version.action] : [],
        ...plexTrailer || onlineTrailer ? [{key: "trailer", icon: "mdi:movie-play-outline", label: "Trailer", onPress: trailer}] : [],
        ...watchlist.available && (item.type === "movie" || show) ? [{
            key: "watchlist", icon: watchlist.onList ? "mdi:bookmark-check" : "mdi:bookmark-plus-outline",
            label: watchlist.onList ? "On your watchlist" : "Add to watchlist", active: watchlist.onList, isLoading: watchlist.busy, onPress: watchlist.toggle,
        }] : [],
        partyAction,
        ...canMarkWatched ? [{
            key: "watched", icon: watched ? "mdi:eye-check" : "mdi:eye-outline", label: watched ? "Watched: mark unwatched" : "Mark watched",
            active: watched, isLoading: markWatched.isPending, onPress: () => markWatched.mutate(),
        }] : [],
        ...rating.action ? [rating.action] : [],
        ...themeAction ? [themeAction] : [],
        ...episode && item.grandparentRatingKey ? [{
            key: "show", icon: "mdi:television-classic", label: `Go to ${item.grandparentTitle ?? "the show"}`,
            onPress: () => nav.item({ratingKey: item.grandparentRatingKey!, type: "show", title: item.grandparentTitle}),
        }] : [],
        {key: "more", icon: "mdi:dots-vertical", label: "More", onPress: () => menu.item(item, {onPage: true})},
    ];

    // What Play plays, for the progress under the summary
    const progress = target ? progressOf(target) : undefined;
    const left = target?.viewOffset && target.duration ? formatDuration(target.duration - target.viewOffset) : undefined;
    const logo = item && (item.type === "movie" || show) ? item.Image?.find(i => i.type === "clearLogo")?.url : undefined;
    const backdrop = !item ? undefined : episode ? art(item.thumb || item.art, 1280, 720) : art(item.art || item.thumb, 1280, 720);
    const tmdb = item && (item.type === "movie" || show) ? extractTmdbId(item) : undefined;

    return (
        <Page bleed>
            <DetailsHeader loading={isLoading || !item || item.type === "season"}
                           eyebrow={episode ? item.grandparentTitle : undefined}
                           title={item?.title ?? ""}
                           logo={logo ? art(logo, 720, 220) : undefined}
                           meta={item ? [...metaParts(item), ...(item.Genre ?? []).slice(0, 2).map(g => g.tag)] : undefined}
                           badges={item ? [...badgesOf(item, watched, version.chosen), ...rating.badge ? [rating.badge] : []] : undefined}
                           summary={item?.summary || item?.tagline}
                           progress={progress}
                           progressLabel={left ? `${playsEpisode ? `${code}  ·  ` : ""}${left} left` : undefined}
                           backdrop={backdrop} actions={actions} icons={icons}/>
            {item && item.type !== "season" ? (
                <View style={{gap: 8}}>
                    <TabStrip tabs={tabs} selected={selected ?? ""} onChange={k => setTab(k as TabKey)}/>
                    {selected === "episodes" ? (
                        show ? <Seasons key={item.ratingKey} show={item} seasons={seasons} loading={loadingSeasons || settling} missing={missing.missing}
                                        initialSeason={(onDeck ?? target)?.parentRatingKey} initialEpisode={(onDeck ?? target)?.ratingKey}/>
                            : <SeasonEpisodes key={item.ratingKey} seasonKey={item.parentRatingKey ?? ""} initialKey={item.ratingKey}
                                              title={item.parentTitle ?? (item.parentIndex !== undefined ? `Season ${item.parentIndex}` : "Episodes")}
                                              onEpisode={e => e.ratingKey !== item.ratingKey && router.replace(tvItemHref(e))}/>
                    ) : selected === "cast" ? (
                        <PlexPeople roles={item.Role} directors={item.Director} writers={item.Writer} producers={item.Producer}
                                    context={{tmdb, type: item.type === "movie" ? "movie" : "tv"}}/>
                    ) : selected === "extras" ? (
                        libraryExtras ? <PlexExtras extras={item.Extras?.Metadata ?? []}/> : <OnlineExtras extras={onlineExtras}/>
                    ) : selected === "related" ? (
                        <Related id={item.ratingKey}/>
                    ) : selected === "details" ? <Details item={item} media={version.chosen}/> : null}
                </View>
            ) : null}
            {rating.panel}
            {version.panel}
        </Page>
    );
}
