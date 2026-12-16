import {useMemo} from "react";
import {Button} from "@heroui/react";
import {usePreferences, useSavePreference} from "../../lib/preferences.ts";
import type {LanguagePrefs} from "../../lib/preferences.ts";
import {Loading, SettingControl, SettingsCard, SettingsList} from "./SettingsKit.tsx";

const CODES = [
    "ar", "bg", "bn", "bs", "ca", "cs", "da", "de", "el", "en", "es", "et", "fa", "fi", "fr", "he", "hi", "hr", "hu", "id", "is", "it", "ja",
    "ko", "lt", "lv", "mk", "ms", "nl", "no", "pl", "pt", "ro", "ru", "sk", "sl", "sq", "sr", "sv", "ta", "te", "th", "tl", "tr", "uk", "ur", "vi", "zh",
];

const MODES: { value: LanguagePrefs["mode"]; label: string; help: string }[] = [
    {value: "plex", label: "As Plex chooses", help: "Subtitles start as they are set for your account in Plex."},
    {value: "manual", label: "Only when I turn them on", help: "Videos start without subtitles."},
    {value: "forced", label: "Only for other languages spoken", help: "Shows subtitles made just for the parts spoken in another language, when the file has them."},
    {value: "foreign", label: "When the audio isn't in my language", help: "Shows full subtitles when the audio is in another language, and otherwise only those for the parts that are."},
    {value: "always", label: "Always", help: "Shows subtitles in your language whenever the file has them."},
];

/** The languages videos start in, for this account. */
export default function LanguageSettings() {
    const {languages, hasLanguages, isLoading} = usePreferences();
    const save = useSavePreference("languages");
    const options = useMemo(() => {
        const names = new Intl.DisplayNames(undefined, {type: "language"});
        return CODES.map(value => ({value, label: names.of(value) ?? value})).sort((a, b) => a.label.localeCompare(b.label));
    }, []);
    if (isLoading) return <Loading/>;

    const set = (patch: Partial<LanguagePrefs>) => {
        const next = {...languages, ...patch};
        save.mutate({audio: next.audio || null, subtitles: next.subtitles || null, mode: next.mode === "plex" ? null : next.mode, sdh: next.sdh});
    };
    // Any mode that shows subtitles needs to know their language
    const needsLanguage = languages.mode !== "plex" && languages.mode !== "manual";
    return (
        <SettingsCard id="languages" title="Audio and subtitle languages"
                      description="Used when a video starts. A track you pick in the player is kept for that movie or episode."
                      actions={hasLanguages && <Button size="sm" variant="flat" isLoading={save.isPending} onPress={() => save.mutate(null)}>Reset</Button>}>
            <SettingsList>
                <SettingControl value={languages.audio || "any"} onChange={v => set({audio: v === "any" ? "" : String(v)})}
                                field={{key: "audio", label: "Audio", kind: "select", help: "Videos without it play their usual audio.",
                                    options: [{value: "any", label: "As Plex chooses"}, ...options]}}/>
                <SettingControl value={languages.mode}
                                onChange={v => {
                                    const mode = v as LanguagePrefs["mode"];
                                    const fallback = languages.audio || navigator.language.split("-")[0];
                                    set({mode, subtitles: languages.subtitles || (CODES.includes(fallback) ? fallback : "en")});
                                }}
                                field={{key: "mode", label: "Show subtitles", kind: "select", help: MODES.find(m => m.value === languages.mode)?.help, options: MODES}}/>
                {needsLanguage && (
                    <SettingControl value={languages.subtitles} onChange={v => set({subtitles: String(v)})}
                                    field={{key: "subtitles", label: "Subtitles", kind: "select", options}}/>
                )}
                {needsLanguage && (
                    <SettingControl value={languages.sdh} onChange={v => set({sdh: v === true})}
                                    field={{key: "sdh", label: "Prefer SDH subtitles", kind: "bool", help: "For the deaf and hard of hearing: they describe sounds and who is speaking."}}/>
                )}
            </SettingsList>
        </SettingsCard>
    );
}
