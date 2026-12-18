// Playback: how the phone's player starts a video. Kept on this phone only,
// like the web's "This browser" options, and never sent to a watch party.
import {useEffect, useState} from "react";
import * as SecureStore from "expo-secure-store";
import {FITS, type Fit, QUALITIES, type Quality} from "../../player/Panel";
import {Section, Divided} from "../../server/ui";
import {type Choice, Note, PickerRow, Screen, SwitchRow} from "./kit";
import {savePlaybackPrefs, usePlaybackPrefs} from "@playarr/app-native";

/** Where the picture fit is kept; the player reads it when it opens. */
const FIT_KEY = "playarr.player.fit";

const qualities: Choice<Quality>[] = QUALITIES.map(q => ({value: q.key, label: q.title, detail: q.note}));
const fits: Choice<Fit>[] = FITS.map(f => ({value: f.key, label: f.title}));

export default function Playback() {
    const prefs = usePlaybackPrefs();
    const [fit, setFit] = useState<Fit>("contain");
    useEffect(() => {
        SecureStore.getItemAsync(FIT_KEY).then(f => FITS.some(x => x.key === f) && setFit(f as Fit)).catch(() => undefined);
    }, []);
    return (
        <Screen>
            <Section title="Starting a video">
                <Divided>{[
                    <PickerRow key="quality" title="Quality" detail="What videos start in. The player still converts them when the phone can't play the file."
                               value={prefs.quality} options={qualities} onChange={quality => savePlaybackPrefs({quality})}/>,
                    <PickerRow key="fit" title="Picture" detail="How the picture fills the screen" value={fit} options={fits}
                               onChange={f => {
                                   setFit(f);
                                   void SecureStore.setItemAsync(FIT_KEY, f).catch(() => undefined);
                               }}/>,
                ]}</Divided>
            </Section>
            <Section title="While watching">
                <Divided>{[
                    <SwitchRow key="intro" title="Auto-skip intro" detail="Skip intros automatically after a 5 second countdown"
                               value={prefs.autoSkipIntro} onChange={autoSkipIntro => savePlaybackPrefs({autoSkipIntro})}/>,
                    <SwitchRow key="next" title="Play the next episode" detail="Go on to the next episode, or the next title in the queue, when one ends"
                               value={prefs.autoNext} onChange={autoNext => savePlaybackPrefs({autoNext})}/>,
                ]}</Divided>
            </Section>
            <Note>Saved on this phone only. Your languages are under Languages, and follow your account.</Note>
        </Screen>
    );
}
