// The TV player's controls, shown over the video while the viewer uses the
// remote: what's playing at the top, and at the bottom the scrubber over one
// row of round buttons. Episodes, Up next and Chapters on the left; −10, Play/Pause
// (focused first) and +10 in the centre; Audio & subtitles, Quality and
// version, Speed, Fit, Watch together and More on the right. A focused button
// shows its name under it, as TV players do.
import {type ReactNode, useState} from "react";
import {ActivityIndicator, Text, View} from "react-native";
import {LinearGradient} from "expo-linear-gradient";
import type {PlexMediaItem} from "@playarr/core";
import type {SyncState} from "@playarr/player-native";
import {colors, radius, tv, tvFocus} from "@playarr/theme";
import {Focusable, Icon} from "@playarr/ui-native";
import {textStyle} from "../Page";
import {SYNC} from "../party/parts";
import type {PanelKind} from "./Panels";

/** A round button with its name shown under it while focused. */
function ControlButton({icon, label, onPress, big, disabled, active, hasTVPreferredFocus, onFocused, children}: {
    icon: string;
    label: string;
    onPress: () => void;
    /** Play/Pause: larger and tinted. */
    big?: boolean;
    disabled?: boolean;
    /** Drawn as on, such as a panel's button while it changes something. */
    active?: boolean;
    hasTVPreferredFocus?: boolean;
    /** It took focus. */
    onFocused?: () => void;
    children?: ReactNode;
}) {
    const size = big ? 56 : 46;
    const [focused, setFocused] = useState(false);
    // 10 dp of air: six buttons on the right (with More) still fit beside the
    // centred three on a 960 dp screen, and a focused one (52 dp scaled 1.06)
    // doesn't reach its neighbour
    return (
        <View className="items-center" style={{width: size + 10}}>
            <Focusable onPress={onPress} disabled={disabled} rounded={radius.full} look="fill" hasTVPreferredFocus={hasTVPreferredFocus}
                       onFocus={() => {
                           setFocused(true);
                           onFocused?.();
                       }} onBlur={() => setFocused(false)}
                       accessibilityRole="button" accessibilityLabel={label}
                       style={{opacity: disabled ? 0.35 : 1, width: size + 2 * tvFocus.ringWidth, height: size + 2 * tvFocus.ringWidth}}>
                {({focused}) => (
                    <View className="items-center justify-center rounded-full"
                          style={{
                              width: size, height: size,
                              backgroundColor: focused ? colors.foreground : big ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.12)",
                          }}>
                        {children ?? <Icon icon={icon} size={big ? 32 : 24} color={focused ? colors.background : active ? colors.primary.DEFAULT : "white"}/>}
                    </View>
                )}
            </Focusable>
            {/* The name under the button while it is focused; drawn over the row's air, so nothing moves */}
            {focused ? (
                <View pointerEvents="none" className="absolute items-center" style={{top: size + 14, left: -60, right: -60}}>
                    <Text className="text-white font-semibold" style={textStyle("meta")} numberOfLines={1}>{label}</Text>
                </View>
            ) : null}
        </View>
    );
}

export interface ControlsProps {
    item: PlexMediaItem | undefined;
    /** Under the title: "Converting the audio", "Converting to 720p". */
    note: string | null;
    isPlaying: boolean;
    loading: boolean;
    /** The scrubber, built by the screen (it follows the clock itself). */
    scrubber: ReactNode;
    /**
     * Which takes focus as the controls appear; null once it has. Kept only
     * until then: a view that keeps hasTVPreferredFocus takes focus back
     * whenever it draws again (Play does as its spinner comes and goes).
     */
    initialFocus: "play" | "scrubber" | null;
    /** The first focus has landed. */
    onInitialFocus: () => void;
    hasEpisodes: boolean;
    hasUpNext: boolean;
    /** The file has chapters to jump between. */
    hasChapters: boolean;
    hasTracks: boolean;
    onToggle: () => void;
    onJump: (seconds: number) => void;
    onPanel: (panel: PanelKind) => void;
    onParty: () => void;
    /** ⋮ More: the item menu (src/menu); no button without it. */
    onMore?: () => void;
    /** While in a watch party: how many watch, and whether this player is with them (shown at the top right). */
    party?: { people: number; state: SyncState };
}

export function Controls({item, note, isPlaying, loading, scrubber, initialFocus, onInitialFocus, hasEpisodes, hasUpNext, hasChapters, hasTracks, onToggle, onJump, onPanel, onParty, onMore, party}: ControlsProps) {
    const episode = item?.type === "episode";
    // Keyed by what the button is, not its name: Play/Pause renamed (as
    // buffering after a seek stops playing for a moment) must stay the same
    // view, or the focus on it is lost and Android hands it to the scrubber
    const button = (key: string, props: Parameters<typeof ControlButton>[0]) => <ControlButton key={key} {...props}/>;

    return (
        <View className="absolute inset-0" pointerEvents="box-none">
            <LinearGradient colors={["rgba(0,0,0,0.8)", "transparent"]} pointerEvents="none"
                            style={{position: "absolute", top: 0, left: 0, right: 0, height: 160}}/>
            <LinearGradient colors={["transparent", "rgba(0,0,0,0.9)"]} pointerEvents="none"
                            style={{position: "absolute", bottom: 0, left: 0, right: 0, height: 280}}/>

            {/* Top: what's playing */}
            <View className="absolute flex-row items-start gap-4" pointerEvents="none"
                  style={{top: tv.safe.vertical, left: tv.safe.horizontal, right: tv.safe.horizontal}}>
                <View className="flex-1 gap-1">
                    {episode ? (
                        <Text className="text-white/75" style={textStyle("body")} numberOfLines={1}>
                            {item?.grandparentTitle} · S{item?.parentIndex} · E{item?.index}
                        </Text>
                    ) : null}
                    <Text className="text-white font-bold" style={textStyle("h1")} numberOfLines={1}>
                        {item?.title ?? ""}{!episode && item?.year ? <Text className="text-white/60 font-normal">  {item.year}</Text> : null}
                    </Text>
                </View>
                <View className="items-end gap-2">
                    {party ? (
                        <View className="flex-row items-center gap-2 rounded-full bg-black/50 px-4 py-2"
                              accessible accessibilityLabel={`Watch party, ${party.people} watching, ${SYNC[party.state].text}`}>
                            <Icon icon="mdi:account-group" size={20} color="white"/>
                            <Text className="text-white font-semibold" style={textStyle("meta")}>{party.people}</Text>
                            <View className="rounded-full" style={{width: 10, height: 10, backgroundColor: SYNC[party.state].color}}/>
                            <Text className="text-white/80" style={textStyle("meta")}>{SYNC[party.state].text}</Text>
                        </View>
                    ) : null}
                    {note ? <Text className="text-default-400" style={textStyle("meta")}>{note}</Text> : null}
                </View>
            </View>

            {/* Bottom: the scrubber over the control row (Up from the scrubber reaches Skip intro when it shows) */}
            <View style={{position: "absolute", left: tv.safe.horizontal, right: tv.safe.horizontal, bottom: tv.safe.vertical}}>
                <View className="gap-4" style={{paddingBottom: 26}}>
                    {scrubber}
                    <View className="flex-row items-start">
                        <View className="flex-1 flex-row items-start">
                            {hasEpisodes ? button("episodes", {icon: "mdi:format-list-numbered", label: "Episodes", onPress: () => onPanel("episodes")}) : null}
                            {hasUpNext ? button("next", {icon: "mdi:skip-next-circle-outline", label: "Up next", onPress: () => onPanel("next")}) : null}
                            {hasChapters ? button("chapters", {icon: "mdi:bookmark-multiple-outline", label: "Chapters", onPress: () => onPanel("chapters")}) : null}
                        </View>
                        <View className="flex-row items-start">
                            {button("back", {icon: "mdi:rewind-10", label: "Back 10 seconds", onPress: () => onJump(-10)})}
                            {button("play", {
                                icon: isPlaying ? "mdi:pause" : "mdi:play", label: isPlaying ? "Pause" : "Play", big: true, onPress: onToggle,
                                hasTVPreferredFocus: initialFocus === "play",
                                onFocused: onInitialFocus,
                                children: loading ? <ActivityIndicator size="large" color={colors.primary.DEFAULT}/> : undefined,
                            })}
                            {button("ahead", {icon: "mdi:fast-forward-10", label: "Ahead 10 seconds", onPress: () => onJump(10)})}
                        </View>
                        <View className="flex-1 flex-row items-start justify-end">
                            {button("tracks", {icon: "mdi:subtitles-outline", label: "Audio & subtitles", disabled: !hasTracks, onPress: () => onPanel("tracks")})}
                            {button("quality", {icon: "mdi:high-definition-box", label: "Quality and version", disabled: !hasTracks, onPress: () => onPanel("quality")})}
                            {button("speed", {icon: "mdi:play-speed", label: "Speed", onPress: () => onPanel("speed")})}
                            {button("fit", {icon: "mdi:fit-to-screen-outline", label: "Fit", onPress: () => onPanel("fit")})}
                            {button("party", {icon: party ? "mdi:account-group" : "mdi:account-group-outline", label: party ? "Watch party" : "Watch together", active: !!party, onPress: onParty})}
                            {onMore ? button("more", {icon: "mdi:dots-vertical", label: "More", onPress: onMore}) : null}
                        </View>
                    </View>
                </View>
            </View>
        </View>
    );
}
