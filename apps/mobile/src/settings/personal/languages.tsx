// Languages: the audio and subtitles videos start with, saved to the account.
import {useMemo} from "react";
import {Text, View} from "react-native";
import {type LanguagePrefs, usePreferences, useSavePreference} from "@playarr/core";
import {Button, toast} from "@playarr/ui-native";
import {Section, Divided} from "../../server/ui";
import {knownLanguage, LANGUAGES} from "@playarr/app-native";
import {Loading, type Choice, Note, PickerRow, Screen, SwitchRow} from "./kit";

const MODES: { value: LanguagePrefs["mode"]; label: string; help: string }[] = [
    {value: "plex", label: "As Plex chooses", help: "Subtitles start as they are set for your account in Plex."},
    {value: "manual", label: "Only when I turn them on", help: "Videos start without subtitles."},
    {value: "forced", label: "Only for other languages spoken", help: "Shows subtitles made just for the parts spoken in another language, when the file has them."},
    {value: "foreign", label: "When the audio isn't in my language", help: "Shows full subtitles when the audio is in another language, and otherwise only those for the parts that are."},
    {value: "always", label: "Always", help: "Shows subtitles in your language whenever the file has them."},
];

export default function Languages() {
    const {languages, hasLanguages, isLoading} = usePreferences();
    const save = useSavePreference("languages", e => toast.error(`Could not save: ${e.message}`));
    const audio = useMemo<Choice<string>[]>(() => [{value: "any", label: "As Plex chooses"}, ...LANGUAGES], []);
    if (isLoading) return <Loading/>;

    const set = (patch: Partial<LanguagePrefs>) => {
        const next = {...languages, ...patch};
        save.mutate({audio: next.audio || null, subtitles: next.subtitles || null, mode: next.mode === "plex" ? null : next.mode, sdh: next.sdh});
    };
    // Any mode that shows subtitles needs to know their language
    const needsLanguage = languages.mode !== "plex" && languages.mode !== "manual";
    return (
        <Screen>
            <Section title="Audio and subtitle languages"
                     right={hasLanguages ? <Button size="sm" variant="light" isLoading={save.isPending} onPress={() => save.mutate(null)}>Reset</Button> : undefined}>
                <Divided>{[
                    <PickerRow key="audio" title="Audio" detail="Videos without it play their usual audio." value={languages.audio || "any"} options={audio}
                               onChange={v => set({audio: v === "any" ? "" : v})}/>,
                    <PickerRow key="mode" title="Show subtitles" detail={MODES.find(m => m.value === languages.mode)?.help} value={languages.mode}
                               options={MODES} onChange={v => set({mode: v, subtitles: knownLanguage(languages.subtitles, languages.audio)})}/>,
                    ...(needsLanguage ? [
                        <PickerRow key="subtitles" title="Subtitles" value={languages.subtitles || knownLanguage()} options={LANGUAGES}
                                   onChange={v => set({subtitles: v})}/>,
                        <SwitchRow key="sdh" title="Prefer SDH subtitles" detail="For the deaf and hard of hearing: they describe sounds and who is speaking."
                                   value={languages.sdh} onChange={sdh => set({sdh})}/>,
                    ] : []),
                ]}</Divided>
            </Section>
            <Note>Used when a video starts. A track you pick in the player is kept for that movie or episode. Saved to your account, so it follows you to every device.</Note>
            {save.isError ? <View><Text className="text-danger text-xs px-5">{save.error.message}</Text></View> : null}
        </Screen>
    );
}
