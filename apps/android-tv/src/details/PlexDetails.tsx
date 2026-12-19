// A Plex title's page on the TV: a movie, a show or an episode (a season
// has its own page, SeasonPage). The header (backdrop on the right; title or
// logo, facts, badges and summary on the left; Resume "S2 · E4" or Play,
// Restart, then Trailer, Watchlist, Watch together, Mark watched and More),
// then a tab strip that switches as focus moves along it: Episodes (season
// chips over a row of episode cards), Cast & crew, Extras, Related and
// Details. The data is the phone's (usePlexDetails); the web's detail page
// shows the same things. As on the web: the trailer and extras play full
// screen (src/trailer), the theme song plays quietly while the page is on
// screen, you can rate the title and, when it has several files, choose
// the version Play starts (headerExtras.tsx), and a show's Episodes tab
// lists the seasons Plex lacks, with a way to get them (MissingSeason.tsx).
import {useEffect, useMemo, useState} from "react";
import {View} from "react-native";
import {useRouter} from "expo-router";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {extractTmdbId, plexApi, type PlexMedia, type PlexMediaItem, resolutionLabel, useChildren, useLibraryCollections, useOnlineExtras} from "@playarr/core";
import {tv} from "@playarr/theme";
import {Button, toast} from "@playarr/ui-native";
import {art, clock, formatBytes, formatDuration, metaParts, progressOf, useMissingSeasons, usePlexDetails} from "@playarr/app-native";
import {Page} from "../Page";
import {useItemMenu} from "../menu";
import {usePartyAction} from "../party/usePartyAction";
import {FocusRow} from "../tv";
import {openTrailer} from "../trailer/open";
import {DetailsHeader, Failed, type HeaderAction, type HeaderBadge, PlexPoster, Shelf, TabStrip, tvItemHref, useTvNav} from "../ui";
import {useRatingAction, useThemeMusicAction, useVersionAction} from "./headerExtras";
import {MissingSeason} from "./MissingSeason";
import {EpisodeTile, FactCard, FactRow, Nothing, OnlineExtras, plexDate, PlexExtras, PlexPeople, Reviews, SeasonChips, SubHeading, Synopsis} from "./parts";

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

/** Chip keys of seasons Plex lacks. */
const MISSING = "missing-";

/**
 * A show's seasons as chips, and the chosen season's episodes as 16:9 cards;
 * "See all" opens the season's page. On the show's own page the seasons
 * Plex lacks follow as faded chips, each showing what can be done about it.
 */
function Episodes({showKey, show, initialSeason, onEpisode}: {
    showKey: string;
    /** The show, on its own page: its missing seasons are listed too. */
    show?: PlexMediaItem;
    /** The season shown first: the next episode's, or the episode's own. */
    initialSeason?: string;
    /** Instead of pushing the episode's page (an episode's page replaces itself). */
    onEpisode?: (episode: PlexMediaItem) => void;
}) {
    const nav = useTvNav();
    const {data: seasons, isLoading} = useChildren(showKey);
    const [chosen, setChosen] = useState<string>();
    const missing = useMissingSeasons(show, seasons);
    // With no season in Plex yet, the first missing one shows rather than an empty row
    const shown = chosen ?? (!isLoading && !seasons?.length && missing.missing.length ? `${MISSING}${missing.missing[0].number}` : undefined);
    const lacking = shown?.startsWith(MISSING) ? missing.missing.find(m => `${MISSING}${m.number}` === shown) : undefined;
    const season = lacking ? undefined : seasons?.find(s => s.ratingKey === (chosen ?? initialSeason)) ?? seasons?.[0];
    const {data: episodes, isLoading: loadingEpisodes} = useChildren(season?.ratingKey ?? "");
    if (!isLoading && !seasons?.length && !missing.missing.length) return <Nothing text="Plex has no episodes of this show yet."/>;
    const options = [
        ...(seasons ?? []).map(s => ({key: s.ratingKey, label: s.title})),
        ...missing.missing.map(m => ({key: `${MISSING}${m.number}`, label: m.name, missing: true})),
    ];
    return (
        <View style={{gap: 4}}>
            <SeasonChips options={options} selected={lacking ? shown : season?.ratingKey} onSelect={setChosen}/>
            {lacking ? <MissingSeason key={lacking.number} season={lacking} missing={missing}/> : <Shelf title={season ? `${season.title}${episodes ? `  ·  ${episodes.length} episode${episodes.length === 1 ? "" : "s"}` : ""}` : "Episodes"}
                   kind="landscape" loading={isLoading || loadingEpisodes} items={episodes} keyOf={e => e.ratingKey}
                   empty="No episodes in this season." onSeeAll={season ? () => nav.item(season) : undefined}
                   renderItem={e => <EpisodeTile episode={e} onPress={onEpisode ? () => onEpisode(e) : undefined}/>}/>}
        </View>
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
            <FocusRow style={{flexDirection: "row", flexWrap: "wrap", gap: 10, paddingHorizontal: tv.safe.horizontal - 3, paddingVertical: 8}}>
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
            <FocusRow style={{flexDirection: "row", flexWrap: "wrap", gap: 10, paddingHorizontal: tv.safe.horizontal - 3, paddingVertical: 8}}>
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

    // Seasons have their own page
    useEffect(() => {
        if (item?.type === "season") router.replace(tvItemHref(item));
    }, [item, router]);

    const tabs = useMemo(() => {
        if (!item) return [];
        const list: { key: TabKey; title: string }[] = [];
        if (item.type === "show" || item.type === "episode") list.push({key: "episodes", title: "Episodes"});
        if (item.Role?.length || item.Director?.length || item.Writer?.length || item.type !== "episode") list.push({key: "cast", title: "Cast & crew"});
        if (item.Extras?.Metadata?.length || onlineExtras.length) list.push({key: "extras", title: "Extras"});
        if (item.type === "movie" || item.type === "show") list.push({key: "related", title: "Related"});
        list.push({key: "details", title: "Details"});
        return list;
    }, [item, onlineExtras.length]);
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
                        show ? <Episodes key={item.ratingKey} showKey={item.ratingKey} show={item} initialSeason={onDeck?.parentRatingKey}/>
                            : <Episodes key={item.ratingKey} showKey={item.grandparentRatingKey ?? ""} initialSeason={item.parentRatingKey}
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
