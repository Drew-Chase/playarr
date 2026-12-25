// A movie or show that isn't in Plex, from TMDB: the same layout as a Plex
// title's page. Request (Add when it skips approval) or where the request
// stands, then Trailer, Watchlist and More; below, the tabs Episodes (season
// chips over the season's episodes), Cast & crew, Extras (Plex's online
// trailers and clips) and Details. It replaces itself with the Plex page once Plex has
// the title, as the phone's does (useTmdbTitle).
import {useEffect, useState} from "react";
import {View} from "react-native";
import {useIsFocused, useRouter} from "expo-router";
import {useQueryClient} from "@tanstack/react-query";
import {type TmdbEpisode, type TmdbTvDetail, useOnlineExtras, useTmdbSeason} from "@playarr/core";
import {tv} from "@playarr/theme";
import {localDate, REQUEST_STATUS, tmdbArt, useTmdbTitle} from "@playarr/app-native";
import {useItemMenu} from "../menu";
import {Page} from "../Page";
import {openTrailer} from "../trailer/open";
import {DetailsHeader, Failed, type HeaderAction, type HeaderBadge, Shelf, TabStrip, tvItemHref} from "../ui";
import {FactCard, FactRow, longDate, Nothing, SeasonChips, SummaryDialog, Synopsis, TmdbEpisodeTile, TmdbPeople, OnlineExtras} from "./parts";

/** A show's seasons as chips and the chosen season's episodes; OK on an episode shows its summary. */
function TmdbEpisodes({show}: { show: TmdbTvDetail }) {
    // Specials (season 0) are left out, unless they are all there is, as on the phone
    const seasons = show.seasons.filter(s => s.season_number > 0 || show.seasons.length === 1);
    const [season, setSeason] = useState(seasons[0]?.season_number);
    const [open, setOpen] = useState<TmdbEpisode | null>(null);
    const {data, isLoading} = useTmdbSeason(String(show.id), season);
    if (!seasons.length) return <Nothing text="TMDB has no seasons of this show yet."/>;
    const chosen = seasons.find(s => s.season_number === season);
    return (
        <View style={{gap: 4}}>
            <SeasonChips options={seasons.map(s => ({key: String(s.season_number), label: s.name}))} selected={String(season)} onSelect={k => setSeason(Number(k))}/>
            <Shelf title={chosen ? `${chosen.name}  ·  ${chosen.episode_count} episode${chosen.episode_count === 1 ? "" : "s"}` : "Episodes"}
                   kind="landscape" loading={isLoading} items={data?.episodes} keyOf={e => String(e.id)} empty="TMDB lists no episodes for this season."
                   renderItem={e => <TmdbEpisodeTile episode={e} onPress={() => setOpen(e)}/>}/>
            <SummaryDialog title={open ? `${open.episode_number}. ${open.name}` : undefined}
                           meta={open ? [`Season ${open.season_number}`, longDate(localDate(open.air_date)), open.runtime ? `${open.runtime} min` : undefined].filter(Boolean).join("  ·  ") : undefined}
                           text={open?.overview} onClose={() => setOpen(null)}/>
        </View>
    );
}

type TabKey = "episodes" | "cast" | "extras" | "details";

export function TmdbDetails({type, id}: { type: "movie" | "tv"; id: string }) {
    const router = useRouter();
    const menu = useItemMenu();
    const qc = useQueryClient();
    const {movie, tv: show, detail, error, title, meta, inPlex, existing, canRequest, autoApproved, request, watchlist} = useTmdbTitle(type, id);
    const [tab, setTab] = useState<TabKey>();
    // Plex's own trailers: Trailer shows only when Plex has one
    const online = useOnlineExtras(Number(id), type);

    // Plex has it now: show its own page. Only in front: replace would take
    // the screen opened over this one (a trailer, a person)
    const isFocused = useIsFocused();
    useEffect(() => {
        if (inPlex && isFocused) router.replace(tvItemHref({ratingKey: inPlex, title: title || undefined}));
    }, [inPlex, isFocused, router, title]);

    if (error && !detail) return <Page bleed><View style={{height: tv.safe.vertical * 3}}/><Failed title="Can't load this title" error={error} onRetry={() => void qc.invalidateQueries({queryKey: ["tmdb", type, id]})}/></Page>;

    const trailer = online.data?.find(e => e.subtype === "trailer");
    const tabs: { key: TabKey; title: string }[] = [
        ...type === "tv" ? [{key: "episodes" as const, title: "Episodes"}] : [],
        {key: "cast", title: "Cast & crew"},
        // Only when Plex has trailers or clips for it
        ...online.data?.length ? [{key: "extras" as const, title: "Extras"}] : [],
        {key: "details", title: "Details"},
    ];
    const selected = tabs.find(t => t.key === tab)?.key ?? tabs[0].key;

    // The wide button: Request (or Add), or nothing when it's requested already or can't be
    const actions: HeaderAction[] = !detail || existing || !canRequest ? [] : [
        {key: "request", icon: "mdi:plus", label: autoApproved ? "Add" : "Request", isLoading: request.isPending, onPress: () => request.mutate()},
    ];
    const icons: HeaderAction[] = !detail ? [] : [
        ...trailer ? [{key: "trailer", icon: "mdi:movie-play-outline", label: "Trailer", onPress: () => openTrailer(router, {title, onlineKey: trailer.key})}] : [],
        ...watchlist.available ? [{
            key: "watchlist", icon: watchlist.onList ? "mdi:bookmark-check" : "mdi:bookmark-plus-outline",
            label: watchlist.onList ? "On your watchlist" : "Add to watchlist", active: watchlist.onList, isLoading: watchlist.busy, onPress: watchlist.toggle,
        }] : [],
        {key: "more", icon: "mdi:dots-vertical", label: "More", onPress: () => menu.tmdb({type, id: Number(id), title, poster: detail.poster_path}, {onPage: true})},
    ];
    const badges: HeaderBadge[] = [];
    if (existing) {
        badges.push({
            label: REQUEST_STATUS[existing.status] ?? existing.status,
            icon: existing.status === "denied" ? "mdi:close-circle-outline" : existing.status === "available" ? "mdi:check" : "mdi:clock-outline",
            color: existing.status === "denied" ? "danger" : existing.status === "available" ? "success" : "primary",
        });
    } else if (detail && !canRequest) badges.push({label: "Not in your libraries", icon: "mdi:information-outline"});
    if (detail?.status) badges.push({label: detail.status});

    const released = movie.data ? longDate(localDate(movie.data.release_date)) : show.data ? longDate(localDate(show.data.first_air_date)) : undefined;
    const crewOf = (...jobs: string[]) => {
        const names = detail?.credits?.crew.filter(c => jobs.includes(c.job)).map(c => c.name) ?? [];
        return names.length ? [...new Set(names)].slice(0, 4).join(", ") : undefined;
    };

    return (
        <Page bleed>
            <DetailsHeader loading={!detail} title={title}
                           meta={detail ? [...meta, ...(detail.genres ?? []).slice(0, 2).map(g => g.name)] : undefined}
                           badges={badges} summary={detail?.overview || detail?.tagline}
                           backdrop={tmdbArt(detail?.backdrop_path, "w1280")} actions={actions} icons={icons}/>
            {detail ? (
                <View style={{gap: 8}}>
                    <TabStrip tabs={tabs} selected={selected} onChange={k => setTab(k as TabKey)}/>
                    {selected === "episodes" && show.data ? <TmdbEpisodes show={show.data}/>
                        : selected === "cast" ? <TmdbPeople cast={detail.credits?.cast ?? []} crew={detail.credits?.crew ?? []}/>
                            : selected === "extras" ? <OnlineExtras extras={online.data} loading={online.isLoading}/>
                                : selected === "details" ? (
                                    <View style={{gap: tv.gap.row}}>
                                        <Synopsis title={title} text={detail.overview} tagline={detail.tagline}/>
                                        <FactRow>
                                            <FactCard title="About" facts={[
                                                {label: type === "movie" ? "Released" : "First aired", value: released},
                                                {label: "Status", value: detail.status},
                                                {label: "TMDB score", value: detail.vote_average ? `${detail.vote_average.toFixed(1)} / 10` : undefined},
                                                {label: "Genres", value: detail.genres?.map(g => g.name).join(", ")},
                                                {label: "Length", value: movie.data?.runtime ? `${movie.data.runtime} min` : undefined},
                                                {label: "Seasons", value: show.data ? String(show.data.number_of_seasons) : undefined},
                                            ]}/>
                                            <FactCard title="Credits" facts={[
                                                {label: "Directed by", value: crewOf("Director")},
                                                {label: "Created by", value: crewOf("Creator")},
                                                {label: "Written by", value: crewOf("Screenplay", "Writer")},
                                                {label: "Based on", value: crewOf("Novel", "Story")},
                                            ]}/>
                                            <FactCard title="Your request" facts={[
                                                {label: "Status", value: existing ? REQUEST_STATUS[existing.status] ?? existing.status : canRequest ? "Not requested" : "You can't request titles"},
                                            ]}/>
                                        </FactRow>
                                    </View>
                                ) : null}
                </View>
            ) : null}
        </Page>
    );
}
