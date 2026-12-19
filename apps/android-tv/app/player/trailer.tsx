// The trailer player's route (src/trailer/TrailerPlayer.tsx), opened with
// openTrailer or playExtra from src/trailer/open.ts. Pushed over the screen
// it opened from, without the top bar or the party banner (it is under
// /player). Params: title, and plex (a library extra's rating key) or online
// (one of Plex's online trailers, by the key /plex/online-extras gave);
// label goes over the title. The pages show Trailer only when Plex has one.
import {useLocalSearchParams, useRouter} from "expo-router";
import {Button} from "@playarr/ui-native";
import {useSession} from "@playarr/app-native";
import {ComingLater} from "../../src/Page";
import {type Clip, TrailerPlayer} from "../../src/trailer";

type Params = { title?: string; plex?: string; online?: string; label?: string };

export default function TrailerRoute() {
    const {title = "", plex, online, label} = useLocalSearchParams<Params>();
    const router = useRouter();
    const {state} = useSession();
    const back = () => router.back();

    if (state.status !== "signed-in") {
        return (
            <ComingLater title={title || "Trailer"} icon="mdi:movie-play-outline"
                         text="Sign in to your Playarr server to play trailers. The titles here are samples to look around with.">
                <Button color="primary" icon="mdi:arrow-left" hasTVPreferredFocus onPress={back}>Back</Button>
            </ComingLater>
        );
    }

    const clip: Clip | null = plex ? {kind: "plex", ratingKey: plex} : online ? {kind: "online", key: online} : null;
    return <TrailerPlayer clip={clip} title={title} label={label || "Trailer"} server={state.server.url}
                          missing={clip ? undefined : "There is no trailer to play."} onExit={back}/>;
}
