// What the lists screens share (the watchlist, playlists, a playlist, a
// collection): the frame of a pushed grid screen with its title and count,
// a note for sample mode, and playing a list through the play queue.
import type {ReactNode} from "react";
import {Text, View} from "react-native";
import {useRouter} from "expo-router";
import type {PlexMediaItem} from "@playarr/core";
import {useQueue} from "@playarr/app-native";
import {shuffled} from "@playarr/player-native";
import {colors, tv} from "@playarr/theme";
import {Button, Icon} from "@playarr/ui-native";
import {Empty, textStyle} from "../Page";
import {FocusRow} from "../tv";
import {useTvNav} from "../ui";

/**
 * A pushed screen whose content scrolls by itself (a grid): the title with an
 * icon and a count, buttons on the right of it, then the content to fill the
 * rest. Pushed screens have no top bar; Back pops them.
 */
export function ListFrame({title, icon, count, actions, children}: {
    title: string;
    /** An `mdi:` icon beside the title. */
    icon: string;
    /** Under the title, such as "12 titles". */
    count?: string;
    /** Buttons at the right of the title, in a FocusRow. */
    actions?: ReactNode;
    children?: ReactNode;
}) {
    return (
        <View className="flex-1 bg-background" style={{paddingTop: tv.safe.vertical}}>
            <View className="flex-row items-center gap-4" style={{paddingHorizontal: tv.safe.horizontal, paddingBottom: 4}}>
                <View className="w-12 h-12 rounded-large bg-primary/15 items-center justify-center">
                    <Icon icon={icon} size={28} color={colors.primary.DEFAULT}/>
                </View>
                <View className="flex-1">
                    <Text className="text-foreground font-bold" style={textStyle("h1")} numberOfLines={1}>{title}</Text>
                    {count ? <Text className="text-default-500" style={textStyle("meta")}>{count}</Text> : null}
                </View>
                {actions ? <FocusRow trapRight style={{flexDirection: "row", gap: 12}}>{actions}</FocusRow> : null}
            </View>
            {children}
        </View>
    );
}

/** "1 title", "3 titles". */
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/** Sample mode has no server: say what the screen would show, with a way to connect. */
export function SignInFirst({title, icon, text}: { title: string; icon: string; text: string }) {
    const router = useRouter();
    return (
        <ListFrame title={title} icon={icon}>
            <Empty icon={icon} title="Connect to a server first" text={text}>
                <Button color="primary" size="lg" icon="mdi:lan-connect" hasTVPreferredFocus onPress={() => router.navigate("/connect")}>
                    Connect to a server
                </Button>
            </Empty>
        </ListFrame>
    );
}

/** Movies and episodes play; shows, seasons and the rest open their page instead. */
export const playable = (item: PlexMediaItem) => item.type === "movie" || item.type === "episode";

/**
 * Playing a list, as the web does: its movies and episodes go into the play
 * queue in order (or shuffled), and the player starts on the first, or on
 * `start` (Play from here); Up next then goes on through the list.
 */
export function usePlayList() {
    const nav = useTvNav();
    const queue = useQueue();
    return (items: PlexMediaItem[], {shuffle = false, start = 0}: { shuffle?: boolean; start?: number } = {}) => {
        const from = items.slice(start).filter(playable);
        const list = shuffle ? shuffled(from) : from;
        if (!list.length) return;
        queue.clear();
        queue.addToQueue(list);
        nav.play(list[0]);
    };
}
