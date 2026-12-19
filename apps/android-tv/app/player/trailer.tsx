// The trailer player's route (src/trailer/TrailerPlayer.tsx), opened with
// openTrailer or playExtra from src/trailer/open.ts. Pushed over the screen
// it opened from, without the top bar or the party banner (it is under
// /player). Params: title, and one of plex (a Plex extra's rating key), yt
// (a YouTube key) or tmdbType with tmdbId (the trailer is looked up on TMDB
// as it opens, as the web's details pages do); label goes over the title.
import {useLocalSearchParams, useRouter} from "expo-router";
import {useQuery} from "@tanstack/react-query";
import {pickTrailer, plexApi} from "@playarr/core";
import {Button} from "@playarr/ui-native";
import {useSession} from "@playarr/app-native";
import {ComingLater} from "../../src/Page";
import {type Clip, TrailerPlayer} from "../../src/trailer";

type Params = { title?: string; plex?: string; yt?: string; tmdbType?: string; tmdbId?: string; label?: string };

export default function TrailerRoute() {
    const {title = "", plex, yt, tmdbType, tmdbId, label} = useLocalSearchParams<Params>();
    const router = useRouter();
    const {state} = useSession();
    const type = tmdbType === "tv" ? "tv" : "movie";
    const id = Number(tmdbId);
    const lookUp = state.status === "signed-in" && !plex && !yt && Number.isInteger(id) && id > 0;
    // The same cache as the details pages' TMDB trailer
    const videos = useQuery({
        queryKey: ["tmdb", "videos", id],
        queryFn: () => plexApi.getTmdbVideos(id, type),
        enabled: lookUp,
    });
    const back = () => router.back();

    if (state.status !== "signed-in") {
        return (
            <ComingLater title={title || "Trailer"} icon="mdi:movie-play-outline"
                         text="Sign in to your Playarr server to play trailers. The titles here are samples to look around with.">
                <Button color="primary" icon="mdi:arrow-left" hasTVPreferredFocus onPress={back}>Back</Button>
            </ComingLater>
        );
    }

    const found = lookUp ? pickTrailer(videos.data?.results) : undefined;
    const clip: Clip | null = plex ? {kind: "plex", ratingKey: plex}
        : yt ? {kind: "youtube", key: yt}
            : found ? {kind: "youtube", key: found.key} : null;
    const missing = clip ? undefined
        : !lookUp ? "There is no trailer to play."
            : videos.isError ? "Couldn't look for a trailer on TMDB. Try again later."
                : videos.isSuccess ? "TMDB has no trailer for this title." : undefined;

    return <TrailerPlayer clip={clip} title={title} label={label || "Trailer"} server={state.server.url} missing={missing} onExit={back}/>;
}
