// Languages on the TV, the phone's (apps/mobile/src/settings/personal/languages.tsx):
// the audio and subtitles videos start with, saved to the account at once.
import {type LanguagePrefs, usePreferences, useSavePreference} from "@playarr/core";
import {Button, toast} from "@playarr/ui-native";
import {knownLanguage, LANGUAGES} from "@playarr/app-native";
import {ChoiceRow, type ChoiceOption, Group, Loading, Note, SectionPage, ToggleRow} from "../kit";

/** The modes with what each does, shown under each choice and under the row. */
const MODES: ChoiceOption<LanguagePrefs["mode"]>[] = [
    {value: "plex", label: "As Plex chooses", detail: "Subtitles start as they are set for your account in Plex."},
    {value: "manual", label: "Only when I turn them on", detail: "Videos start without subtitles."},
    {value: "forced", label: "Only for other languages spoken", detail: "Shows subtitles made just for the parts spoken in another language, when the file has them."},
    {value: "foreign", label: "When the audio isn't in my language", detail: "Shows full subtitles when the audio is in another language, and otherwise only those for the parts that are."},
    {value: "always", label: "Always", detail: "Shows subtitles in your language whenever the file has them."},
];

const AUDIO: ChoiceOption<string>[] = [{value: "any", label: "As Plex chooses"}, ...LANGUAGES];

export default function Languages() {
    const {languages, hasLanguages, isLoading} = usePreferences();
    const save = useSavePreference("languages", e => toast.error(`Could not save: ${e.message}`));
    if (isLoading) return <SectionPage><Loading/></SectionPage>;

    const set = (patch: Partial<LanguagePrefs>) => {
        const next = {...languages, ...patch};
        save.mutate({audio: next.audio || null, subtitles: next.subtitles || null, mode: next.mode === "plex" ? null : next.mode, sdh: next.sdh});
    };
    // Any mode that shows subtitles needs to know their language
    const needsLanguage = languages.mode !== "plex" && languages.mode !== "manual";
    return (
        <SectionPage>
            <Group title="Audio and subtitle languages"
                   right={hasLanguages ? <Button size="sm" variant="light" isLoading={save.isPending} onPress={() => save.mutate(null)}>Reset</Button> : undefined}>
                <ChoiceRow label="Audio" detail="Videos without it play their usual audio." value={languages.audio || "any"} options={AUDIO}
                           onChange={v => set({audio: v === "any" ? "" : v})}/>
                <ChoiceRow label="Show subtitles" detail={MODES.find(m => m.value === languages.mode)?.detail} value={languages.mode} options={MODES}
                           onChange={v => set({mode: v, subtitles: knownLanguage(languages.subtitles, languages.audio)})}/>
                {needsLanguage ? (
                    <>
                        <ChoiceRow label="Subtitles" value={languages.subtitles || knownLanguage()} options={LANGUAGES} onChange={v => set({subtitles: v})}/>
                        <ToggleRow label="Prefer SDH subtitles" detail="For the deaf and hard of hearing: they describe sounds and who is speaking."
                                   value={languages.sdh} onChange={sdh => set({sdh})}/>
                    </>
                ) : null}
            </Group>
            <Note>Used when a video starts. A track you pick in the player is kept for that movie or episode. Saved to your account, so it follows you to every device.</Note>
            {save.isError ? <Note tone="danger">{save.error.message}</Note> : null}
        </SectionPage>
    );
}
