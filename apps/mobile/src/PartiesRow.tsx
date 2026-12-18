// Home's "Watch together" row: the watch parties this user may join, open to
// everyone or limited to people who include them. Each is a wide card with
// what's playing (the frame where the party is, every few seconds, over the
// title's art), a live or paused badge, who's in it and its host; tapping
// joins and opens the player at the room's position. Hidden when there are none.
import {useState} from "react";
import {ActivityIndicator, Image, Pressable, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {LinearGradient} from "expo-linear-gradient";
import Animated, {FadeIn} from "react-native-reanimated";
import {authHeaders, partyHostName, partyStatusLabel, useJoinableParties, useMetadata, usePartyFrame, type WatchRoom} from "@playarr/core";
import {colors} from "@playarr/theme";
import {HubRow, Icon, toast} from "@playarr/ui-native";
import {art} from "./media";
import {useParty} from "./party";
import {useUser} from "./session";

const WIDTH = 280, HEIGHT = 158;
/** Frames that may fail (a busy Plex) before a card settles for the title's art. */
const MAX_FRAME_ERRORS = 3;

function Faces({room}: { room: WatchRoom }) {
    const shown = room.participants.slice(0, 3);
    const more = room.participants.length - shown.length;
    if (!shown.length) return null;
    return (
        <View className="flex-row items-center">
            {shown.map((p, i) => (
                <View key={p.user_id} className="rounded-full bg-default-200 items-center justify-center overflow-hidden border-2"
                      style={{width: 26, height: 26, marginLeft: i ? -8 : 0, borderColor: colors.background}}>
                    {p.thumb ? <Image source={{uri: p.thumb}} style={{width: 26, height: 26}}/>
                        : <Text className="text-foreground text-[11px] font-semibold">{p.username.slice(0, 1).toUpperCase()}</Text>}
                </View>
            ))}
            {more > 0 ? (
                <View className="rounded-full bg-default-200 items-center justify-center border-2"
                      style={{width: 26, height: 26, marginLeft: -8, borderColor: colors.background}}>
                    <Text className="text-foreground text-[10px] font-semibold">+{more}</Text>
                </View>
            ) : null}
        </View>
    );
}

const FILL = {position: "absolute", width: WIDTH, height: HEIGHT} as const;

/**
 * The frame where the party is, over the title's art. A new frame loads
 * unseen and fades in over the last, so the card never flashes; going back
 * to a frame already loaded brings it to the top. A title without preview
 * thumbnails keeps its art: three frames failing before any loaded.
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
    const {data: item} = useMetadata(room.media_id);
    const frame = usePartyFrame(room, fetchedAt);
    const live = room.status === "watching";
    const backdrop = art(item?.art || item?.thumb, WIDTH * 2, HEIGHT * 2);
    const title = item?.grandparentTitle ?? item?.title ?? room.media_title ?? room.name ?? "Nothing playing yet";
    const episode = item?.type === "episode" ? `S${item.parentIndex} · E${item.index} · ` : "";
    const people = room.participants.length;
    return (
        <Pressable onPress={onPress} disabled={busy} accessibilityRole="button"
                   accessibilityLabel={`Join ${mine ? "your" : `${partyHostName(room)}'s`} watch party: ${title}`}
                   className="rounded-large overflow-hidden bg-content2 active:opacity-80" style={{width: WIDTH, height: HEIGHT}}>
            {backdrop ? <Image source={backdrop} style={FILL} resizeMode="cover"/>
                : <View className="absolute inset-0 items-center justify-center"><Icon icon="mdi:account-group" size={44} color={colors.default[400]}/></View>}
            {/* A new title starts over: its frames, and whether it has any */}
            <PartyFrame key={`${room.media_id}:${room.media_version ?? ""}`} uri={frame}/>
            <LinearGradient colors={["rgba(0,0,0,0.35)", "transparent", "rgba(0,0,0,0.9)"]} locations={[0, 0.35, 1]}
                            style={{position: "absolute", left: 0, right: 0, top: 0, bottom: 0}}/>
            <View className="flex-row items-center justify-between p-2.5">
                <View className={`flex-row items-center gap-1.5 h-6 px-2 rounded-full ${live ? "bg-primary" : "bg-black/60"}`}>
                    <View className="w-1.5 h-1.5 rounded-full" style={{backgroundColor: live ? colors.background : colors.default[400]}}/>
                    <Text className={`text-[11px] font-bold uppercase ${live ? "text-black" : "text-white"}`}>{partyStatusLabel(room)}</Text>
                </View>
                <Faces room={room}/>
            </View>
            <View className="flex-1"/>
            <View className="flex-row items-end gap-2 px-3 pb-2.5">
                <View className="flex-1">
                    <Text className="text-white text-base font-bold" numberOfLines={1}>{title}</Text>
                    <Text className="text-white/75 text-xs" numberOfLines={1}>
                        {episode}{mine ? "Your party" : `${partyHostName(room)}'s party`} · {people} watching
                    </Text>
                </View>
                <View className="w-9 h-9 rounded-full bg-primary items-center justify-center">
                    {busy ? <ActivityIndicator size="small" color={colors.background}/> : <Icon icon="mdi:play" size={20} color={colors.background}/>}
                </View>
            </View>
        </Pressable>
    );
}

export function PartiesRow() {
    const router = useRouter();
    const party = useParty();
    const user = useUser();
    const {data: rooms, dataUpdatedAt} = useJoinableParties(party.room?.id);
    const [joining, setJoining] = useState<string | null>(null);
    if (!rooms?.length) return null;

    const join = async (room: WatchRoom) => {
        setJoining(room.id);
        try {
            await party.join(room.id);
            if (room.media_id) {
                router.push({pathname: "/player/[id]", params: {id: room.media_id, ...(room.media_version ? {v: String(room.media_version)} : {})}});
            } else {
                router.push("/party");
            }
        } catch {
            toast.error("Couldn't join the watch party");
        } finally {
            setJoining(null);
        }
    };

    return (
        <HubRow title="Watch Together" items={rooms} keyOf={r => r.id} onSeeAll={() => router.push("/party")}
                renderItem={r => <PartyCard room={r} fetchedAt={dataUpdatedAt} mine={r.host_user_id === user.id} busy={joining === r.id} onPress={() => void join(r)}/>}/>
    );
}
