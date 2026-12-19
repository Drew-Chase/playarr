// This TV › Appearance, the phone's Appearance (apps/mobile/src/settings/personal/appearance.tsx):
// how Home looks on this TV. Continue Watching shows a show's poster (the
// default) or the episode's own still, the web's toggle on its Continue
// Watching row. A show's seasons show as cards or chips, and a season's
// episodes as a grid or a row. Kept on this TV only (homeArt and showLayout in
// @playarr/app-native); each change applies at once.
import {type ContinueWatchingArt, type EpisodesLayout, type SeasonsLayout, useContinueWatchingArt, useEpisodesLayout, useSeasonsLayout} from "@playarr/app-native";
import {ChoiceRow, type ChoiceOption, Group, Note, SectionPage} from "../kit";

const arts: ChoiceOption<ContinueWatchingArt>[] = [
    {value: "poster", label: "Show poster", detail: "An episode shows its show's poster, as a tall card"},
    {value: "thumbnail", label: "Episode thumbnail", detail: "An episode shows its own still, and a movie its backdrop, as a wide card"},
];

const seasonLayouts: ChoiceOption<SeasonsLayout>[] = [
    {value: "cards", label: "Season cards", detail: "A grid of season posters; OK opens a season"},
    {value: "chips", label: "Season chips", detail: "A row of season names over the chosen season's episodes"},
];

const episodeLayouts: ChoiceOption<EpisodesLayout>[] = [
    {value: "grid", label: "Grid", detail: "Three cards to a row, scrolling down"},
    {value: "row", label: "Row", detail: "One row of cards that scrolls sideways"},
];

export default function Appearance() {
    const [art, setArt] = useContinueWatchingArt();
    const [seasons, setSeasons] = useSeasonsLayout();
    const [episodes, setEpisodes] = useEpisodesLayout();
    return (
        <SectionPage>
            <Group title="Home">
                <ChoiceRow label="Continue Watching" detail="The picture each title in Continue Watching shows"
                           value={art} options={arts} onChange={setArt}/>
            </Group>
            <Group title="Shows">
                <ChoiceRow label="Seasons" detail="How a show's page lists its seasons" value={seasons} options={seasonLayouts} onChange={setSeasons}/>
                <ChoiceRow label="Episodes" detail="How a season's episodes are laid out" value={episodes} options={episodeLayouts} onChange={setEpisodes}/>
            </Group>
            <Note>Saved on this TV only.</Note>
        </SectionPage>
    );
}
