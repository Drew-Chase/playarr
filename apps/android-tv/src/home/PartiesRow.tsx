// Home's "Watch Together" row, first above every other row as on the phone:
// the watch parties this user may join. Each card shows what's playing (the
// frame where the party is, every few seconds, over the title's art), a live
// or paused badge, who's in it and its host. OK joins and opens the player
// at the room's position (the party screen when nothing plays yet), as on
// the phone. See all opens the party screen. Hidden when there are none. A party has no item menu, so
// Menu does nothing on its cards. The list is useJoinableRooms in
// @playarr/app-native, the frames usePartyFrame in @playarr/core.
import {useState} from "react";
import {ActivityIndicator, Image, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {LinearGradient} from "expo-linear-gradient";
import Animated, {FadeIn} from "react-native-reanimated";
import {authHeaders, partyHostName, partyStatusLabel, useMetadata, usePartyFrame, type WatchRoom} from "@playarr/core";
import {colors, radius} from "@playarr/theme";
import {Focusable, Icon} from "@playarr/ui-native";
import {art, useJoinableRooms} from "@playarr/app-native";
import {tvPlayerHref} from "../ui";
import {textStyle} from "../Page";
import {Row} from "./Rows";

const WIDTH = 320, HEIGHT = 180;
/** Frames that may fail (a busy Plex) before a card settles for the title's art. */
const MAX_FRAME_ERRORS = 3;
const FILL = {position: "absolute", width: WIDTH, height: HEIGHT} as const;
const FACE = 30;

function Faces({room}: { room: WatchRoom }) {
    const shown = room.participants.slice(0, 3);
    const more = room.participants.length - shown.length;
    if (!shown.length) return null;
    return (
        <View className="flex-row items-center">
            {shown.map((p, i) => (
                <View key={p.user_id} className="rounded-full bg-default-200 items-center justify-center overflow-hidden border-2"
                      style={{width: FACE, height: FACE, marginLeft: i ? -10 : 0, borderColor: colors.background}}>
                    {p.thumb ? <Image source={{uri: p.thumb}} style={{width: FACE, height: FACE}}/>
                        : <Text className="text-foreground font-semibold" style={textStyle("meta")}>{(p.username || "Guest").slice(0, 1).toUpperCase()}</Text>}
                </View>
            ))}
            {more > 0 ? (
                <View className="rounded-full bg-default-200 items-center justify-center border-2"
                      style={{width: FACE, height: FACE, marginLeft: -10, borderColor: colors.background}}>
                    <Text className="text-foreground font-semibold" style={{fontSize: 14, lineHeight: 18}}>+{more}</Text>
                </View>
            ) : null}
        </View>
    );
}

/**
 * The frame where the party is, over the title's art. A new frame loads
 * unseen and fades in over the last, so the card never flashes. A title
 * without preview thumbnails keeps its art: three frames failing before any
 * loaded.
 */
function PartyFrame({uri}: { uri: string | undefined }) {
    const [loaded, setLoaded] = useState<string[]>([]);
    const [errors, setErrors] = useState(0);
    if (!uri || (errors >= MAX_FRAME_ERRORS && !loaded.length)) return null;
    const shown = (loaded.includes(uri) ? [...loaded.filter(u => u !== uri), uri] : loaded).slice(-2);
    return (
        <>
            {shown.map(u => (
                <Animated.Image key={u} entering={FadeIn.duration(600)} source={{uri: u, headers: authHeaders()}} style={FILL} resizeMode="cover"/>
            ))}
            {!loaded.includes(uri) ? (
                <Image key={`next-${uri}`} source={{uri, headers: authHeaders()}} style={[FILL, {opacity: 0}]}
                       onLoad={() => setLoaded(l => [...l.slice(-1), uri])}
                       onError={() => setErrors(n => n + 1)}/>
            ) : null}
        </>
    );
}

function PartyCard({room, fetchedAt, mine, busy, onPress}: { room: WatchRoom; fetchedAt: number; mine: boolean; busy: boolean; onPress: () => void }) {
    const {data: item} = useMetadata(room.media_id ?? "");
    const frame = usePartyFrame(room, fetchedAt);
    const live = room.status === "watching";
    const backdrop = art(item?.art || item?.thumb, WIDTH * 2, HEIGHT * 2);
    const title = item?.grandparentTitle ?? item?.title ?? room.media_title ?? room.name ?? "Nothing playing yet";
    const episode = item?.type === "episode" ? `S${item.parentIndex} · E${item.index} · ` : "";
    const host = mine ? "Your party" : `${partyHostName(room)}'s party`;
    return (
        <Focusable onPress={busy ? undefined : onPress} rounded={radius.large}
                   accessibilityRole="button" accessibilityLabel={`Join ${mine ? "your" : `${partyHostName(room)}'s`} watch party: ${title}`}>
            <View className="rounded-large overflow-hidden bg-content2" style={{width: WIDTH, height: HEIGHT}}>
                {backdrop ? <Image source={backdrop} style={FILL} resizeMode="cover"/>
                    : <View className="absolute inset-0 items-center justify-center"><Icon icon="mdi:account-group" size={52} color={colors.default[400]}/></View>}
                {/* A new title starts over: its frames, and whether it has any */}
                <PartyFrame key={`${room.media_id}:${room.media_version ?? ""}`} uri={frame}/>
                <LinearGradient colors={["rgba(0,0,0,0.35)", "transparent", "rgba(0,0,0,0.9)"]} locations={[0, 0.35, 1]}
                                style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
                <View className="flex-row items-center justify-between p-3">
                    <View className={`flex-row items-center gap-1.5 h-7 px-2.5 rounded-full ${live ? "bg-primary" : "bg-black/60"}`}>
                        <View className="w-2 h-2 rounded-full" style={{backgroundColor: live ? colors.background : colors.default[400]}}/>
                        <Text className={`font-bold uppercase ${live ? "text-black" : "text-white"}`} style={textStyle("meta")}>{partyStatusLabel(room)}</Text>
                    </View>
                    <Faces room={room}/>
                </View>
                <View className="flex-1"/>
                <View className="flex-row items-end gap-2 px-3 pb-3">
                    <View className="flex-1">
                        <Text className="text-white font-bold" style={textStyle("body")} numberOfLines={1}>{title}</Text>
                        <Text className="text-white/75" style={textStyle("meta")} numberOfLines={1}>
                            {episode}{host} · {room.participants.length} watching
                        </Text>
                    </View>
                    <View className="w-10 h-10 rounded-full bg-primary items-center justify-center">
                        {busy ? <ActivityIndicator size="small" color={colors.background}/> : <Icon icon="mdi:play" size={24} color={colors.background}/>}
                    </View>
                </View>
            </View>
        </Focusable>
    );
}

export function PartiesRow() {
    const router = useRouter();
    const {rooms, fetchedAt, joining, join, isMine} = useJoinableRooms(room => {
        if (room.media_id) router.push(tvPlayerHref({ratingKey: room.media_id}, room.media_version ? {version: room.media_version} : {}));
        else router.push("/party");
    });
    return (
        <Row row={{
            key: "parties", title: "Watch Together", items: rooms, keyOf: r => r.id, kind: "landscape",
            onSeeAll: () => router.push("/party"),
            renderItem: r => <PartyCard room={r} fetchedAt={fetchedAt} mine={isMine(r)} busy={joining === r.id} onPress={() => void join(r)}/>,
        }}/>
    );
}
