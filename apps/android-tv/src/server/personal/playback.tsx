// This TV › Playback, the phone's Playback (apps/mobile/src/settings/personal/playback.tsx)
// with the TV's own height limit: how the player starts a video, kept on this
// TV only (playbackPrefs in @playarr/app-native, and the picture fit the
// player keeps), never sent to a watch party. Each change applies at once.
import {useEffect, useState} from "react";
import * as SecureStore from "expo-secure-store";
import {MAX_HEIGHTS, type MaxHeight, QUALITIES, type Quality} from "@playarr/player-native";
import {savePlaybackPrefs, usePlaybackPrefs} from "@playarr/app-native";
import {FIT_KEY, FITS, type Fit} from "../../player/Panels";
import {ChoiceRow, type ChoiceOption, Group, Note, SectionPage, ToggleRow} from "../kit";

const qualities: ChoiceOption<Quality>[] = QUALITIES.map(q => ({value: q.key, label: q.title, detail: q.note}));
const fits: ChoiceOption<Fit>[] = FITS.map(f => ({value: f.key, label: f.title, detail: f.note}));
const heights: ChoiceOption<MaxHeight>[] = MAX_HEIGHTS.map(h => ({value: h.key, label: h.title, detail: h.note}));

export default function Playback() {
    const prefs = usePlaybackPrefs();
    const [fit, setFit] = useState<Fit>("contain");
    useEffect(() => {
        SecureStore.getItemAsync(FIT_KEY).then(f => FITS.some(x => x.key === f) && setFit(f as Fit)).catch(() => undefined);
    }, []);
    return (
        <SectionPage>
            <Group title="Starting a video">
                <ChoiceRow label="Quality" detail="What videos start in. The player still converts them when the TV can't play the file."
                           value={prefs.quality} options={qualities} onChange={quality => savePlaybackPrefs({quality})}/>
                <ChoiceRow label="This TV plays up to" detail="Taller videos are converted down to this. Leave it at No limit unless 4K stutters."
                           value={prefs.maxHeight} options={heights} onChange={maxHeight => savePlaybackPrefs({maxHeight})}/>
                <ChoiceRow label="Picture" detail="How the picture fills the screen" value={fit} options={fits}
                           onChange={f => {
                               setFit(f);
                               void SecureStore.setItemAsync(FIT_KEY, f).catch(() => undefined);
                           }}/>
            </Group>
            <Group title="While watching">
                <ToggleRow label="Auto-skip intro" detail="Skip intros automatically after a 5 second countdown"
                           value={prefs.autoSkipIntro} onChange={autoSkipIntro => savePlaybackPrefs({autoSkipIntro})}/>
                <ToggleRow label="Play the next episode" detail="Go on to the next episode, or the next title in the queue, when one ends"
                           value={prefs.autoNext} onChange={autoNext => savePlaybackPrefs({autoNext})}/>
            </Group>
            <Note>Saved on this TV only. Your languages are under Languages, and follow your account.</Note>
        </SectionPage>
    );
}
