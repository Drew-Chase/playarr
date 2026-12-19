// A season of a Plex show that Plex doesn't have (the web's
// MissingSeasonCard), shown when its chip is chosen in the Episodes tab: a
// line about it, what you can do (search for it and monitor it in Sonarr
// with arr.manage, or request the show through the usual requests flow
// when Sonarr doesn't have it), then TMDB's episodes of it, dimmed until
// they air. OK on an episode shows its summary.
import {type ReactNode, useState} from "react";
import {Text, View} from "react-native";
import {type TmdbEpisode, useTmdbSeason} from "@playarr/core";
import {tv} from "@playarr/theme";
import {Button} from "@playarr/ui-native";
import {localDate, type MissingSeason as Missing, REQUEST_STATUS, type useMissingSeasons} from "@playarr/app-native";
import {textStyle} from "../Page";
import {FocusRow} from "../tv";
import {Shelf} from "../ui";
import {longDate, SummaryDialog, TmdbEpisodeTile} from "./parts";

type MissingSeasons = ReturnType<typeof useMissingSeasons>;

export function MissingSeason({season, missing}: { season: Missing; missing: MissingSeasons }) {
    const {data, isLoading} = useTmdbSeason(missing.tmdbId ? String(missing.tmdbId) : undefined, season.number);
    const [open, setOpen] = useState<TmdbEpisode | null>(null);
    const aired = season.airDate && season.airDate <= new Date();
    const facts = [
        "Not in Plex",
        season.episodes ? `${season.episodes} episode${season.episodes === 1 ? "" : "s"}` : undefined,
        season.airDate ? `${aired ? "Aired" : "Airs"} ${longDate(season.airDate)}` : undefined,
        season.monitored === undefined ? undefined : season.monitored ? "Monitored in Sonarr" : "Not monitored in Sonarr",
    ].filter(Boolean).join("  ·  ");

    let buttons: ReactNode;
    if (missing.action === "search") {
        buttons = (
            <>
                <Button icon="mdi:magnify" color="primary" isLoading={missing.search.isPending}
                        onPress={() => missing.search.mutate(season.number)}>Search for it</Button>
                <Button icon={season.monitored ? "mdi:bookmark-off-outline" : "mdi:bookmark-outline"} variant="flat" isLoading={missing.monitor.isPending}
                        onPress={() => missing.monitor.mutate({season: season.number, on: !season.monitored})}>
                    {season.monitored ? "Stop monitoring" : "Monitor"}
                </Button>
            </>
        );
    } else if (missing.action === "request") {
        buttons = missing.request ? (
            <Button icon="mdi:clock-outline" variant="flat" isDisabled>{REQUEST_STATUS[missing.request.status] ?? missing.request.status}</Button>
        ) : (
            <Button icon="mdi:plus" color="primary" isLoading={missing.requestShow.isPending} onPress={() => missing.requestShow.mutate()}>
                {missing.autoApproved ? "Add the show" : "Request the show"}
            </Button>
        );
    }
    const note = missing.action === "none"
        ? missing.series ? "Someone who manages downloads can search for it in Sonarr." : "Someone who can request titles can ask for it."
        : missing.action === "request" && !missing.request ? "Asks for the whole show, with every season." : undefined;

    return (
        <View style={{gap: 4}}>
            <View style={{paddingHorizontal: tv.safe.horizontal, gap: 6, paddingTop: 4}}>
                <Text className="text-foreground font-bold" style={textStyle("h2")} numberOfLines={1}>{season.name}</Text>
                <Text className="text-default-500" style={textStyle("meta")} numberOfLines={1}>{facts}</Text>
                {note ? <Text className="text-default-500" style={textStyle("meta")} numberOfLines={2}>{note}</Text> : null}
            </View>
            {buttons ? (
                <FocusRow style={{flexDirection: "row", gap: 12, paddingHorizontal: tv.safe.horizontal - 3, paddingVertical: 8}}>
                    {buttons}
                </FocusRow>
            ) : null}
            <Shelf title="Episodes" kind="landscape" loading={isLoading} items={data?.episodes} keyOf={e => String(e.id)}
                   empty="TMDB lists no episodes for this season yet."
                   renderItem={e => <TmdbEpisodeTile episode={e} onPress={() => setOpen(e)}/>}/>
            <SummaryDialog title={open ? `${open.episode_number}. ${open.name}` : undefined}
                           meta={open ? [season.name, longDate(localDate(open.air_date)), open.runtime ? `${open.runtime} min` : undefined].filter(Boolean).join("  ·  ") : undefined}
                           text={open?.overview} onClose={() => setOpen(null)}/>
        </View>
    );
}
