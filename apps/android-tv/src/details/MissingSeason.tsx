// A season of a Plex show that Plex doesn't have (the web's
// MissingSeasonCard and the TMDB season page it opens). On the show's page
// it is a card in the Seasons grid (MissingSeasonPoster): TMDB's artwork,
// faded under a download mark and "Not in Plex". OK opens its own page
// (MissingSeasonPage, the season route with `missing`): the header says
// what is known about it and offers what you can do (search for it and
// monitor it in Sonarr with arr.manage, or request the show through the
// usual requests flow when Sonarr doesn't have it), then TMDB's episodes
// of it in a grid, dimmed until they air. OK on an episode shows its summary.
import {useEffect, useState} from "react";
import {Image, Text, View} from "react-native";
import {type Href, useIsFocused, useRouter} from "expo-router";
import {useQueryClient} from "@tanstack/react-query";
import {type TmdbEpisode, useChildren, useMetadata, useSonarrSeries, useTmdbSeason, useTmdbTvDetail} from "@playarr/core";
import {colors, radius, tv} from "@playarr/theme";
import {Focusable, Icon} from "@playarr/ui-native";
import {art, localDate, type MissingSeason as Missing, REQUEST_STATUS, tmdbArt, useMissingSeasons} from "@playarr/app-native";
import {Page, textStyle} from "../Page";
import {DetailsHeader, Failed, type HeaderAction, type HeaderBadge, tvItemHref, useTvNav} from "../ui";
import {episodeCount, EpisodesView, longDate, SummaryDialog, TmdbEpisodeTile} from "./parts";

/** A missing season's page: the season route, by the show's key and the season's number. */
export function missingSeasonHref(showKey: string, season: Missing): Href {
    return {pathname: "/season/[id]", params: {id: showKey, missing: String(season.number), title: season.name}};
}

/** A season Plex lacks, in a show's Seasons grid. */
export function MissingSeasonPoster({showKey, season, width}: { showKey: string; season: Missing; width: number }) {
    const router = useRouter();
    const poster = tmdbArt(season.poster);
    return (
        <Focusable rounded={radius.large} style={{width}} onPress={() => router.push(missingSeasonHref(showKey, season))}
                   accessibilityRole="button" accessibilityLabel={`${season.name}, not in Plex`}>
            {({focused}) => (
                <View className="gap-1.5" style={{paddingBottom: 6}}>
                    <View className="rounded-large overflow-hidden bg-content1 items-center justify-center gap-2"
                          style={{width: width - 6, aspectRatio: 2 / 3, borderWidth: 1, borderStyle: "dashed", borderColor: colors.default[300]}}>
                        {poster ? <Image source={{uri: poster}} resizeMode="cover" style={{position: "absolute", width: "100%", height: "100%", opacity: 0.3}}/> : null}
                        <Icon icon="mdi:cloud-download-outline" size={32} color={colors.default[600]}/>
                        <Text className="font-semibold text-center" style={[textStyle("meta"), {color: colors.default[700]}]}>Not in Plex</Text>
                    </View>
                    <Text className="font-medium" style={[textStyle("body"), {paddingHorizontal: 4, color: focused ? colors.foreground : colors.default[600]}]} numberOfLines={1}>
                        {season.name}
                    </Text>
                    {season.episodes ? (
                        <Text style={[textStyle("meta"), {paddingHorizontal: 4, color: focused ? colors.default[700] : colors.default[500]}]} numberOfLines={1}>
                            {episodeCount(season.episodes)}
                        </Text>
                    ) : null}
                </View>
            )}
        </Focusable>
    );
}

/** The page of season `number` of the Plex show `showKey`, which Plex doesn't have. */
export function MissingSeasonPage({showKey, number}: { showKey: string; number: number }) {
    const router = useRouter();
    const nav = useTvNav();
    const qc = useQueryClient();
    const {data: show, isLoading, error} = useMetadata(showKey);
    const {data: seasons} = useChildren(showKey);
    const missing = useMissingSeasons(show, seasons);
    // The queries useMissingSeasons reads (shared, no extra requests): until they settle the season and
    // what you can do about it aren't known, and the header's buttons would change after the first took focus
    const tmdbShow = useTmdbTvDetail(missing.tmdbId ? String(missing.tmdbId) : undefined);
    const sonarr = useSonarrSeries(!!missing.tmdbId);
    const settling = !seasons || (!!missing.tmdbId && (tmdbShow.isLoading || sonarr.isLoading));
    const season = missing.missing.find(m => m.number === number);
    const {data: tmdb, isLoading: loadingEpisodes} = useTmdbSeason(missing.tmdbId ? String(missing.tmdbId) : undefined, number);
    const [open, setOpen] = useState<TmdbEpisode | null>(null);
    const isFocused = useIsFocused();
    const arrived = seasons?.find(s => s.index === number);

    // The season came into Plex (on the way back to this page): its own page instead.
    // Only in front: replace would take the screen opened over this one
    useEffect(() => {
        if (arrived && isFocused) router.replace(tvItemHref({ratingKey: arrived.ratingKey, type: "season", title: arrived.title}));
    }, [arrived, isFocused, router]);

    if (error && !show) return <Page bleed><View style={{height: tv.safe.vertical * 3}}/><Failed title="Can't load this show" error={error} onRetry={() => void qc.invalidateQueries({queryKey: ["plex", "metadata", showKey]})}/></Page>;

    const name = season?.name ?? tmdb?.name ?? `Season ${number}`;
    const airDate = season?.airDate ?? localDate(tmdb?.air_date);
    const aired = airDate && airDate <= new Date();
    const episodes = season?.episodes ?? tmdb?.episodes.length;
    const actions: HeaderAction[] = [];
    const icons: HeaderAction[] = [];
    const badges: HeaderBadge[] = [{label: "Not in Plex", icon: "mdi:cloud-download-outline"}];
    if (season && missing.action === "search") {
        actions.push({key: "search", icon: "mdi:magnify", label: "Search for it", isLoading: missing.search.isPending, onPress: () => missing.search.mutate(number)});
        icons.push({
            key: "monitor", icon: season.monitored ? "mdi:bookmark-check" : "mdi:bookmark-outline", active: season.monitored,
            label: season.monitored ? "Monitored: stop monitoring" : "Monitor in Sonarr", isLoading: missing.monitor.isPending,
            onPress: () => missing.monitor.mutate({season: number, on: !season.monitored}),
        });
    } else if (season && missing.action === "request") {
        // A disabled button can't take the page's first focus: an open request is a badge
        if (missing.request) badges.push({label: REQUEST_STATUS[missing.request.status] ?? missing.request.status, icon: "mdi:clock-outline", color: "warning"});
        else actions.push({
            key: "request", icon: "mdi:plus", label: missing.autoApproved ? "Add the show" : "Request the show",
            isLoading: missing.requestShow.isPending, onPress: () => missing.requestShow.mutate(),
        });
    }
    // Always one button, so the page has a first focus when there is nothing you can do about the season
    if (show) icons.push({
        key: "show", icon: "mdi:television-classic", label: `Go to ${show.title}`,
        onPress: () => nav.item({ratingKey: show.ratingKey, type: "show", title: show.title}),
    });
    if (season?.monitored !== undefined && missing.action !== "search") badges.push({label: season.monitored ? "Monitored in Sonarr" : "Not monitored in Sonarr", icon: "mdi:bookmark-outline"});
    const note = !season ? undefined : missing.action === "none"
        ? missing.series ? "Someone who manages downloads can search for it in Sonarr." : "Someone who can request titles can ask for it."
        : missing.action === "request" && !missing.request ? "Asks for the whole show, with every season." : undefined;

    return (
        <Page bleed>
            <DetailsHeader loading={isLoading || !show || settling} eyebrow={show?.title} title={name}
                           meta={[episodes ? episodeCount(episodes) : undefined, airDate ? `${aired ? "Aired" : "Airs"} ${longDate(airDate)}` : undefined].filter((m): m is string => !!m)}
                           badges={badges} summary={season?.overview || tmdb?.overview || undefined}
                           backdrop={show ? art(show.art || show.thumb, 1280, 720) : undefined} actions={actions} icons={icons}>
                {note ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={2}>{note}</Text> : null}
            </DetailsHeader>
            <EpisodesView title="Episodes" items={tmdb?.episodes} keyOf={e => String(e.id)}
                          loading={isLoading || loadingEpisodes} empty="TMDB lists no episodes for this season yet."
                          renderItem={(e, width) => <TmdbEpisodeTile episode={e} width={width} onPress={() => setOpen(e)}/>}/>
            <SummaryDialog title={open ? `E${open.episode_number} · ${open.name}` : undefined}
                           meta={open ? [name, longDate(localDate(open.air_date)), open.runtime ? `${open.runtime} min` : undefined].filter(Boolean).join("  ·  ") : undefined}
                           text={open?.overview} onClose={() => setOpen(null)}/>
        </Page>
    );
}
