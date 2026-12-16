import {Button, Popover, PopoverContent, PopoverTrigger, Slider, Switch} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import type {PlexMediaItem} from "../../lib/types.ts";
import {useThemeMusic, useThemeMusicPrefs} from "../../hooks/useThemeMusic.ts";

/** Plays a title's theme song, with a small button to stop it or change its volume. */
export default function ThemeMusicControl({item}: { item: PlexMediaItem }) {
    const {playing, available, stop} = useThemeMusic(item);
    const [prefs, setPrefs] = useThemeMusicPrefs();
    if (!available) return null;

    return (
        <Popover placement="bottom-start">
            <PopoverTrigger>
                <Button size="sm" variant="light" isIconOnly radius="full" aria-label="Theme music"
                        className={playing ? "text-primary" : "text-default-500"}>
                    <Icon icon={playing ? "mdi:music-note" : prefs.enabled ? "mdi:music-note-outline" : "mdi:music-note-off-outline"} width="18"
                          className={playing ? "animate-pulse" : ""}/>
                </Button>
            </PopoverTrigger>
            <PopoverContent className="w-64 p-4 items-stretch gap-3">
                <div className="flex items-center justify-between gap-3">
                    <div>
                        <p className="text-sm font-medium">Theme music</p>
                        <p className="text-xs text-default-500">Plays on detail pages in this browser</p>
                    </div>
                    <Switch size="sm" aria-label="Play theme music" isSelected={prefs.enabled}
                            onValueChange={enabled => setPrefs({enabled})}/>
                </div>
                <Slider size="sm" label="Volume" aria-label="Theme music volume" minValue={0} maxValue={1} step={0.05}
                        isDisabled={!prefs.enabled} value={prefs.volume}
                        getValue={v => `${Math.round(Number(v) * 100)}%`}
                        onChange={v => setPrefs({volume: Array.isArray(v) ? v[0] : v})}/>
                {playing && (
                    <Button size="sm" variant="flat" startContent={<Icon icon="mdi:stop" width="16"/>} onPress={stop}>
                        Stop for now
                    </Button>
                )}
            </PopoverContent>
        </Popover>
    );
}
