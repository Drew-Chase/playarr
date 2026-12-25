// A season's page: the header (the show's name over the season, Resume or
// Play the next episode, Restart, the seasons before and after, Mark
// watched, your rating, the theme music, Watch together, the show's page and
// More), then its episodes as
// a grid of 16:9 cards, several a row, each opening the episode's page;
// coming down into the grid lands on the episode Play plays. Moving to the
// season before or after swaps the page in place, as the phone's swipe does.
import {useEffect} from "react";
import {View} from "react-native";
import {useRouter} from "expo-router";
import {useQueryClient} from "@tanstack/react-query";
import {tv} from "@playarr/theme";
import {toast} from "@playarr/ui-native";
import {art, clock, formatDuration, metaParts, neighbours, progressOf, usePlexDetails} from "@playarr/app-native";
import {Page} from "../Page";
import {useItemMenu} from "../menu";
import {usePartyAction} from "../party/usePartyAction";
import {DetailsHeader, Failed, type HeaderAction, tvItemHref, useTvNav} from "../ui";
import {useRatingAction, useThemeMusicAction} from "./headerExtras";
import {episodeCount, EpisodeTile, EpisodesView} from "./parts";

export function SeasonPage({id}: { id: string }) {
    const router = useRouter();
    const nav = useTvNav();
    const menu = useItemMenu();
    const qc = useQueryClient();
    const {item, isLoading, error, target, resumeAt, watched, markWatched, canMarkWatched, seasonEpisodes, siblings} = usePlexDetails(id);
    const partyAction = usePartyAction(target);
    const {prev, next} = neighbours(siblings, id);
    const rating = useRatingAction(item?.type === "season" ? item : undefined);
    const themeAction = useThemeMusicAction(item?.type === "season" ? item : undefined);

    // Anything but a season has the title page
    useEffect(() => {
        if (item && item.type !== "season") router.replace(tvItemHref({ratingKey: item.ratingKey, title: item.title}));
    }, [item, router]);

    // A failed refetch (offline after a change) keeps the page it already shows
    if (error && !item) return <Page bleed><View style={{height: tv.safe.vertical * 3}}/><Failed title="Can't load this season" error={error} onRetry={() => void qc.invalidateQueries({queryKey: ["plex", "metadata", id]})}/></Page>;

    const code = target ? `E${target.index}` : "";
    // Play stays enabled while the episodes load: a disabled button can't take the page's first focus
    const play = (fromStart?: boolean) => target ? nav.play(target, {fromStart}) : toast("Nothing to play in this season yet");
    const move = (key: string) => router.setParams({id: key});
    const actions: HeaderAction[] = !item ? [] : [
        {key: "play", icon: "mdi:play", label: !target ? "Play" : resumeAt ? `Resume ${code}` : `Play ${code}`, onPress: () => play()},
        ...resumeAt ? [{key: "restart", icon: "mdi:restart", label: "Restart", onPress: () => play(true)}] : [],
    ];
    const icons: HeaderAction[] = !item ? [] : [
        ...prev ? [{key: "prev", icon: "mdi:chevron-left", label: prev.title, onPress: () => move(prev.ratingKey)}] : [],
        ...next ? [{key: "next", icon: "mdi:chevron-right", label: next.title, onPress: () => move(next.ratingKey)}] : [],
        ...canMarkWatched ? [{
            key: "watched", icon: watched ? "mdi:eye-check" : "mdi:eye-outline", label: watched ? "Watched: mark unwatched" : "Mark watched",
            active: watched, isLoading: markWatched.isPending, onPress: () => markWatched.mutate(),
        }] : [],
        ...rating.action ? [rating.action] : [],
        ...themeAction ? [themeAction] : [],
        partyAction,
        ...item.parentRatingKey ? [{
            key: "show", icon: "mdi:television-classic", label: `Go to ${item.parentTitle ?? "the show"}`,
            onPress: () => nav.item({ratingKey: item.parentRatingKey!, type: "show", title: item.parentTitle}),
        }] : [],
        {key: "more", icon: "mdi:dots-vertical", label: "More", onPress: () => menu.item(item, {onPage: true})},
    ];
    const left = target?.viewOffset && target.duration ? formatDuration(target.duration - target.viewOffset) : undefined;

    return (
        <Page bleed>
            {/* Keyed by season too: its buttons go while the next one loads, so the first of them takes focus again */}
            <DetailsHeader key={`header-${id}`} loading={isLoading || !item || item.type !== "season"}
                           eyebrow={item?.parentTitle} title={item?.title ?? ""}
                           meta={item ? metaParts(item) : undefined}
                           badges={[...watched ? [{label: "Watched", icon: "mdi:check", color: "success" as const}] : [], ...rating.badge ? [rating.badge] : []]}
                           summary={item?.summary}
                           progress={target ? progressOf(target) : undefined}
                           progressLabel={left ? `${code}  ·  ${left} left` : resumeAt ? `${code} at ${clock(resumeAt)}` : undefined}
                           backdrop={item ? art(item.art || item.thumb, 1280, 720) : undefined}
                           actions={actions} icons={icons}/>
            {item?.type === "season" ? (
                // Keyed by season: moving to the next one starts its grid afresh, on its next episode
                <EpisodesView key={id} title={seasonEpisodes?.length ? `Episodes  ·  ${episodeCount(seasonEpisodes.length)}` : "Episodes"}
                              items={seasonEpisodes} keyOf={e => e.ratingKey}
                              loading={!seasonEpisodes} empty="No episodes in this season." initialKey={target?.ratingKey}
                              renderItem={(e, width) => <EpisodeTile episode={e} width={width}/>}/>
            ) : null}
            {rating.panel}
        </Page>
    );
}
