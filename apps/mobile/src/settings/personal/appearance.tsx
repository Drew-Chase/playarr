// Appearance: how Home looks on this phone. Kept on this phone only, like the
// web's toggle on its Continue Watching row (which it keeps per browser).
import {type ContinueWatchingArt, useContinueWatchingArt} from "@playarr/app-native";
import {Divided, Section} from "../../server/ui";
import {type Choice, Note, PickerRow, Screen} from "./kit";

const arts: Choice<ContinueWatchingArt>[] = [
    {value: "poster", label: "Show poster", detail: "An episode shows its show's poster, as a tall card"},
    {value: "thumbnail", label: "Episode thumbnail", detail: "An episode shows its own still, and a movie its backdrop, as a wide card"},
];

export default function Appearance() {
    const [art, setArt] = useContinueWatchingArt();
    return (
        <Screen>
            <Section title="Home">
                <Divided>{[
                    <PickerRow key="continue-watching" title="Continue Watching" detail="The picture each title in Continue Watching shows"
                               value={art} options={arts} onChange={setArt}/>,
                ]}</Divided>
            </Section>
            <Note>Saved on this phone only.</Note>
        </Screen>
    );
}
