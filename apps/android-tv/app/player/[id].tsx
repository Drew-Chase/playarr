// The player: a placeholder until the player phase, so every Play, Resume
// and episode on the browse screens already opens it (useTvNav().play). It
// is pushed over the screen it opened from, without the top bar, and Back
// pops it. Params: id (the rating key), title, start ("0" to start over),
// v (a version's index).
import {useLocalSearchParams, useRouter} from "expo-router";
import {Button} from "@playarr/ui-native";
import {ComingLater} from "../../src/Page";

export default function Player() {
    const {title} = useLocalSearchParams<{ id: string; title?: string; start?: string; v?: string }>();
    const router = useRouter();
    return (
        <ComingLater title={title ?? "Player"} icon="mdi:play-circle-outline"
                     text="The player comes in a later phase of the TV app. Until then, watch on the web or the phone app.">
            <Button color="primary" icon="mdi:arrow-left" hasTVPreferredFocus onPress={() => router.back()}>Back</Button>
        </ComingLater>
    );
}
