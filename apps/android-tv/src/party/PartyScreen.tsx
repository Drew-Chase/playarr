// Watch together on the TV, the phone's party screen (apps/mobile/app/
// party.tsx) at ten feet. Outside a party: start one (a side panel), join
// with a code (the code pad) or pick an open party, in two columns. In a
// party: its invite (the code in large type beside a QR code of its link,
// as a TV has no camera to scan with), what's on with "Watch with everyone",
// who is watching, and Leave or End for everyone (which asks first). The
// player follows the room by itself. Opened from the account menu, the top
// bar's party button and Home's Watch Together row.
import {type ReactNode, useEffect, useRef, useState} from "react";
import {Text, View} from "react-native";
import {useRouter} from "expo-router";
import {partyHostName, useMetadata, type WatchRoom} from "@playarr/core";
import {colors, tv} from "@playarr/theme";
import {Button, Chip, Icon, toast} from "@playarr/ui-native";
import {useJoinableRooms, useParty, useSession} from "@playarr/app-native";
import {Empty, Page, textStyle} from "../Page";
import {Row} from "../library/ui";
import {tvPlayerHref} from "../ui";
import {JoinDialog} from "./JoinDialog";
import {Avatar, Invite, People, ROOM_STATUS} from "./parts";
import {StartPanel} from "./StartPanel";
import {usePartyExit} from "./usePartyExit";

/** A titled block of the screen, as the phone's. */
function Block({title, children, flex}: { title: string; children: ReactNode; flex?: number }) {
    return (
        <View className="gap-3" style={flex ? {flex} : undefined}>
            <Text className="text-default-500 font-semibold" style={textStyle("meta")}>{title}</Text>
            <View className="bg-content1 rounded-large border border-divider p-5 gap-4">{children}</View>
        </View>
    );
}

function Heading({title, children}: { title: string; children?: ReactNode }) {
    return (
        <View className="flex-row items-center gap-4" style={{paddingHorizontal: tv.safe.horizontal, paddingBottom: 20}}>
            <View className="rounded-full bg-primary/15 items-center justify-center" style={{width: 64, height: 64}}>
                <Icon icon="mdi:account-group" size={34} color={colors.primary.DEFAULT}/>
            </View>
            <View className="flex-1 gap-1">
                <Text className="text-foreground font-bold" style={textStyle("h1")} numberOfLines={1}>{title}</Text>
                {children}
            </View>
        </View>
    );
}

/** The room's title: what Plex calls it, else the name the room was told. */
function useNowPlaying(room: WatchRoom) {
    const {data: item} = useMetadata(room.media_id ?? "");
    if (!room.media_id) return null;
    if (item?.type === "episode") return `${item.grandparentTitle} · S${item.parentIndex} · E${item.index} · ${item.title}`;
    return item?.title ?? room.media_title ?? "Something";
}

function InParty() {
    const router = useRouter();
    const party = useParty();
    const room = party.room!;
    const nowPlaying = useNowPlaying(room);
    const exit = usePartyExit();
    // "Next in queue" goes as the queue empties, with focus on it: the main
    // button mounts again, so its preferred focus takes it rather than nothing
    const queued = room.episode_queue.length;
    const pressedNext = useRef(false);
    const [mainKey, setMainKey] = useState(0);
    useEffect(() => {
        if (queued || !pressedNext.current) return;
        pressedNext.current = false;
        setMainKey(k => k + 1);
    }, [queued]);
    const watch = () => router.push(tvPlayerHref({ratingKey: room.media_id}, room.media_version ? {version: room.media_version} : {}));

    return (
        <>
            <Heading title={room.name || "Watch party"}>
                <View className="flex-row items-center gap-3">
                    <Text className="text-default-500" style={textStyle("body")}>{party.isHost ? "You're the host" : `Hosted by ${partyHostName(room)}`}</Text>
                    <Chip color={party.connected ? "success" : "warning"}>{party.connected ? "Connected" : "Reconnecting"}</Chip>
                </View>
            </Heading>
            {/* What to press comes first, high enough that its focus never scrolls the header away */}
            <View className="flex-row gap-6" style={{paddingHorizontal: tv.safe.horizontal}}>
                <View className="gap-6" style={{flex: 3}}>
                    <Block title="Now playing">
                        <Text className="text-foreground font-semibold" style={textStyle("h2")} numberOfLines={2}>{nowPlaying ?? "Nothing yet"}</Text>
                        <Text className="text-default-500" style={textStyle("body")}>
                            {room.media_id ? ROOM_STATUS[room.status] ?? room.status : "Play any movie or episode and everyone here follows."}
                        </Text>
                        <View className="flex-row gap-3">
                            {room.media_id ? (
                                <Button key={`watch-${mainKey}`} color="primary" size="lg" icon="mdi:play" hasTVPreferredFocus onPress={watch}>Watch with everyone</Button>
                            ) : (
                                <Button key={`find-${mainKey}`} color="primary" size="lg" icon="mdi:magnify" hasTVPreferredFocus onPress={() => router.push("/search")}>Find something</Button>
                            )}
                            {room.episode_queue.length ? (
                                <Button variant="flat" size="lg" icon="mdi:skip-next" onPress={() => {
                                    pressedNext.current = true;
                                    party.nextInQueue();
                                }}>{`Next in queue (${room.episode_queue.length})`}</Button>
                            ) : null}
                        </View>
                    </Block>
                    <Block title={`Watching (${room.participants.length})`}>
                        <People room={room} buffering={party.bufferingUserIds}/>
                    </Block>
                </View>
                <View className="gap-6" style={{flex: 2}}>
                    <Block title="Invite">
                        <Invite room={room} compact/>
                    </Block>
                    <View className="flex-row gap-3">
                        <Button variant="flat" size="lg" icon="mdi:exit-run" onPress={exit.leave}>Leave</Button>
                        {party.isHost ? (
                            <Button variant="flat" size="lg" color="danger" icon="mdi:close-circle" onPress={exit.end}>End for everyone</Button>
                        ) : null}
                    </View>
                </View>
            </View>
            {exit.dialogs}
        </>
    );
}

function OpenParty({room, mine, busy, onPress}: { room: WatchRoom; mine: boolean; busy: boolean; onPress: () => void }) {
    const nowPlaying = useNowPlaying(room);
    const host = mine ? "Your party" : room.name || `${partyHostName(room)}'s party`;
    return (
        <Row title={host} disabled={busy} onPress={onPress}
             detail={`${room.participants.length} watching${nowPlaying ? ` · ${nowPlaying}` : ""}`}
             right={<Avatar name={partyHostName(room)} thumb={room.participants.find(p => p.user_id === room.host_user_id)?.thumb} size={36}/>}
             icon={busy ? "mdi:loading" : "mdi:account-group"}/>
    );
}

function NotInParty() {
    const [starting, setStarting] = useState(false);
    const [joining, setJoining] = useState(false);
    const rooms = useJoinableRooms(() => toast.success("Joined the watch party"));
    // An empty room of one's own (left by its host) isn't worth showing, as on the phone
    const open = (rooms.rooms ?? []).filter(r => !rooms.isMine(r) || r.participants.length > 0);
    return (
        <>
            <Heading title="Watch together">
                <Text className="text-default-500" style={textStyle("body")}>Play, pause and skip in sync with friends on the web, phones and TVs.</Text>
            </Heading>
            <View className="flex-row gap-6" style={{paddingHorizontal: tv.safe.horizontal}}>
                <Block title="Start or join" flex={2}>
                    <Row icon="mdi:play-circle" title="Start a watch party" detail="Then play something: everyone follows" hasTVPreferredFocus
                         onPress={() => setStarting(true)}/>
                    <Row icon="mdi:keyboard-outline" title="Join with a code" detail="The code is on the host's screen" onPress={() => setJoining(true)}/>
                </Block>
                <Block title="Open parties" flex={3}>
                    {open.length ? open.map(r => (
                        <OpenParty key={r.id} room={r} mine={rooms.isMine(r)} busy={rooms.joining === r.id} onPress={() => void rooms.join(r)}/>
                    )) : (
                        <Text className="text-default-500" style={textStyle("body")}>
                            {rooms.rooms ? "No open parties right now. Start one, and friends find it on their Home." : "Looking for parties…"}
                        </Text>
                    )}
                </Block>
            </View>
            <StartPanel isOpen={starting} onClose={() => setStarting(false)} onStarted={() => setStarting(false)}/>
            <JoinDialog isOpen={joining} onClose={() => setJoining(false)} onJoined={() => setJoining(false)}/>
        </>
    );
}

export function PartyScreen() {
    const router = useRouter();
    const {state} = useSession();
    const party = useParty();
    if (state.status !== "signed-in") {
        return (
            <Page scroll={false}>
                <Empty icon="mdi:account-group" title="Watch together" text="Sign in to your Playarr server to watch with friends. The titles here are samples to look around with.">
                    <Button color="primary" icon="mdi:arrow-left" hasTVPreferredFocus onPress={() => router.back()}>Back</Button>
                </Empty>
            </Page>
        );
    }
    // Keyed, so the first focus lands again as the screen switches between its two states
    return <Page key={party.room ? "in" : "out"}>{party.room ? <InParty/> : <NotInParty/>}</Page>;
}
