// Watch together: start a party, join one with its code or from the open
// ones, and while in a party, who's in it, what's on, and the invite code to
// share. Playback itself follows the room in the player. A TV's invite QR
// code is a playarr://party?code=… link: it opens here and joins with the code.
import {useEffect, useState} from "react";
import {Image, RefreshControl, ScrollView, Share, Text, View} from "react-native";
import {type Href, useLocalSearchParams, useNavigation, useRouter} from "expo-router";
import {SafeAreaView} from "react-native-safe-area-context";
import {useQuery, useQueryClient} from "@tanstack/react-query";
import {partyHostName, type WatchPartyAccessMode, watchPartyApi, type WatchRoom} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Input, toast} from "@playarr/ui-native";
import {Header} from "../src/Header";
import {useParty, useUser} from "@playarr/app-native";

function Avatar({name, thumb, size = 36}: { name: string; thumb?: string; size?: number }) {
    return (
        <View className="rounded-full bg-default-200 items-center justify-center overflow-hidden" style={{width: size, height: size}}>
            {thumb ? <Image source={{uri: thumb}} style={{width: size, height: size}}/>
                : <Text className="text-foreground font-semibold" style={{fontSize: size * 0.42}}>{name.slice(0, 1).toUpperCase()}</Text>}
        </View>
    );
}

function Block({title, children}: { title?: string; children: React.ReactNode }) {
    return (
        <View className="gap-2">
            {title ? <Text className="text-default-500 text-xs font-semibold uppercase px-5">{title}</Text> : null}
            <View className="bg-content1 rounded-large mx-4 border border-divider p-4 gap-3">{children}</View>
        </View>
    );
}

const STATUS: Record<string, string> = {
    idle: "Nothing playing yet",
    loading: "Getting everyone ready",
    watching: "Playing",
    paused: "Paused",
    buffering: "Waiting for someone to catch up",
};

function InParty() {
    const router = useRouter();
    const navigation = useNavigation();
    const party = useParty();
    const room = party.room!;
    const [closing, setClosing] = useState(false);
    const share = () => {
        if (!room.invite_code) return;
        void Share.share({message: `Join my Playarr watch party with the code ${room.invite_code}`});
    };
    const watch = () => {
        const player: Href = {pathname: "/player/[id]", params: {id: room.media_id, ...(room.media_version ? {v: String(room.media_version)} : {})}};
        // Opened from the player: go back to it, never a second player over it
        if (navigation.getState()?.routes.some(r => r.name === "player/[id]")) router.dismissTo(player);
        else router.push(player);
    };
    return (
        <View className="gap-5">
            <View className="items-center gap-2 px-6 pt-2">
                <View className="w-16 h-16 rounded-full bg-primary/15 items-center justify-center">
                    <Icon icon="mdi:account-group" size={32} color={colors.primary.DEFAULT}/>
                </View>
                <Text className="text-foreground text-2xl font-bold text-center">{room.name || "Watch party"}</Text>
                <View className="flex-row items-center gap-2">
                    <Text className="text-default-500 text-sm">{party.isHost ? "You're the host" : `Hosted by ${partyHostName(room)}`}</Text>
                    <Chip color={party.connected ? "success" : "warning"}>{party.connected ? "Connected" : "Reconnecting"}</Chip>
                </View>
            </View>

            {room.invite_code ? (
                <Block title="Invite code">
                    <View className="flex-row items-center gap-3">
                        <Text className="flex-1 text-foreground text-3xl font-bold tracking-widest" selectable>{room.invite_code}</Text>
                        <Button variant="flat" icon="mdi:share-variant" onPress={share}>Share</Button>
                    </View>
                    <Text className="text-default-500 text-xs">Friends enter it under Watch together, in the app or on the web.</Text>
                </Block>
            ) : null}

            <Block title="Now playing">
                <Text className="text-foreground text-base font-medium">{room.media_title || (room.media_id ? "Something" : "Nothing yet")}</Text>
                <Text className="text-default-500 text-sm">
                    {room.media_id ? STATUS[room.status] ?? room.status : "Play any movie or episode and everyone here follows."}
                </Text>
                {room.media_id ? (
                    <Button color="primary" icon="mdi:play" onPress={watch}>
                        Watch with everyone
                    </Button>
                ) : (
                    <Button variant="flat" icon="mdi:magnify" onPress={() => router.push("/search")}>Find something</Button>
                )}
                {room.episode_queue.length ? (
                    <Button variant="flat" icon="mdi:skip-next" onPress={party.nextInQueue}>{`Next in queue (${room.episode_queue.length})`}</Button>
                ) : null}
            </Block>

            <Block title={`Watching (${room.participants.length})`}>
                {room.participants.map(p => (
                    <View key={p.user_id} className="flex-row items-center gap-3">
                        <Avatar name={p.username || "Guest"} thumb={p.thumb}/>
                        <Text className="flex-1 text-foreground text-base" numberOfLines={1}>{p.username || "Guest"}</Text>
                        {party.bufferingUserIds.includes(p.user_id) ? <Chip color="warning">Loading</Chip> : null}
                        {p.user_id === room.host_user_id ? <Chip color="primary">Host</Chip> : null}
                    </View>
                ))}
            </Block>

            <View className="flex-row gap-2 px-4">
                <View className="flex-1">
                    <Button variant="flat" icon="mdi:exit-run" onPress={() => {
                        party.leave();
                        toast("Left the watch party");
                    }}>Leave</Button>
                </View>
                {party.isHost ? (
                    <View className="flex-1">
                        <Button variant="flat" color="danger" icon="mdi:close-circle" isLoading={closing} onPress={async () => {
                            setClosing(true);
                            try {
                                await party.close();
                                toast.success("Watch party ended");
                            } catch (e) {
                                toast.error((e as Error).message);
                            } finally {
                                setClosing(false);
                            }
                        }}>End for everyone</Button>
                    </View>
                ) : null}
            </View>
        </View>
    );
}

function RoomRow({room, onJoin, busy}: { room: WatchRoom; onJoin: () => void; busy: boolean }) {
    return (
        <View className="flex-row items-center gap-3">
            <Avatar name={partyHostName(room)} thumb={room.participants.find(p => p.user_id === room.host_user_id)?.thumb}/>
            <View className="flex-1">
                <Text className="text-foreground text-base" numberOfLines={1}>{room.name || `${partyHostName(room)}'s party`}</Text>
                <Text className="text-default-500 text-xs" numberOfLines={1}>
                    {room.participants.length} watching{room.media_title ? ` · ${room.media_title}` : ""}
                </Text>
            </View>
            <Button size="sm" color="primary" variant="flat" isLoading={busy} onPress={onJoin}>Join</Button>
        </View>
    );
}

function NotInParty() {
    const party = useParty();
    const user = useUser();
    const qc = useQueryClient();
    const [name, setName] = useState("");
    const [access, setAccess] = useState<WatchPartyAccessMode>("everyone");
    const [code, setCode] = useState("");
    const [busy, setBusy] = useState<string | null>(null);
    const rooms = useQuery({queryKey: ["watch-party", "rooms"], queryFn: watchPartyApi.list, refetchInterval: 10_000});
    const [refreshing, setRefreshing] = useState(false);

    const run = async (key: string, action: () => Promise<unknown>, done: string) => {
        setBusy(key);
        try {
            await action();
            toast.success(done);
        } catch (e) {
            toast.error((e as Error).message);
        } finally {
            setBusy(null);
        }
    };
    const open = (rooms.data ?? []).filter(r => r.host_user_id !== user.id || r.participants.length > 0);

    return (
        <ScrollView contentContainerClassName="pb-10 gap-5"
                    refreshControl={<RefreshControl refreshing={refreshing} tintColor={colors.primary.DEFAULT} colors={[colors.primary.DEFAULT]}
                                                    progressBackgroundColor={colors.content1} onRefresh={async () => {
                        setRefreshing(true);
                        await qc.invalidateQueries({queryKey: ["watch-party"]});
                        setRefreshing(false);
                    }}/>}>
            <View className="items-center gap-2 px-8 pt-2">
                <View className="w-16 h-16 rounded-full bg-primary/15 items-center justify-center">
                    <Icon icon="mdi:account-group" size={32} color={colors.primary.DEFAULT}/>
                </View>
                <Text className="text-foreground text-2xl font-bold text-center">Watch together</Text>
                <Text className="text-default-500 text-sm text-center">Play, pause and skip in sync with friends on the web, phones and TVs.</Text>
            </View>

            <Block title="Start a party">
                <Input placeholder="Name (optional)" value={name} onChangeText={setName}/>
                <View className="flex-row gap-2">
                    {([["everyone", "Anyone here"], ["invite_only", "With a code"]] as const).map(([key, label]) => (
                        <View key={key} className="flex-1">
                            <Button variant={access === key ? "flat" : "light"} color={access === key ? "primary" : "default"}
                                    icon={access === key ? "mdi:check" : undefined} onPress={() => setAccess(key)}>{label}</Button>
                        </View>
                    ))}
                </View>
                <Button color="primary" icon="mdi:play-circle" isLoading={busy === "create"}
                        onPress={() => run("create", () => party.create({name: name.trim() || undefined, accessMode: access}), "Watch party started")}>
                    Start
                </Button>
            </Block>

            <Block title="Join with a code">
                <View className="flex-row gap-2 items-center">
                    <View className="flex-1">
                        <Input placeholder="Invite code" value={code} onChangeText={t => setCode(t.toUpperCase())} autoCapitalize="characters"
                               autoCorrect={false} returnKeyType="go"
                               onSubmitEditing={() => code.trim() && run("code", () => party.joinByCode(code), "Joined the watch party")}/>
                    </View>
                    <Button color="primary" isDisabled={!code.trim()} isLoading={busy === "code"}
                            onPress={() => run("code", () => party.joinByCode(code), "Joined the watch party")}>Join</Button>
                </View>
            </Block>

            {open.length ? (
                <Block title="Open parties">
                    {open.map(r => (
                        <RoomRow key={r.id} room={r} busy={busy === r.id} onJoin={() => run(r.id, () => party.join(r.id), "Joined the watch party")}/>
                    ))}
                </Block>
            ) : null}
        </ScrollView>
    );
}

export default function PartyScreen() {
    const party = useParty();
    const router = useRouter();
    // A code from a TV's invite QR joins at once. The param is cleared
    // whatever happens, so it never joins again later (after leaving, say),
    // and a newer link is handled the same way.
    const {code: linked} = useLocalSearchParams<{ code?: string }>();
    useEffect(() => {
        const code = linked?.trim().toUpperCase();
        if (!code) return;
        router.setParams({code: undefined});
        if (party.room) {
            if (party.room.invite_code?.toUpperCase() !== code) toast.error("You're already in a watch party. Leave it to join another.");
            return;
        }
        party.joinByCode(code).then(
            () => toast.success("Joined the watch party"),
            (e: Error) => toast.error(e.message),
        );
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [linked]);
    return (
        <SafeAreaView edges={["top"]} className="flex-1 bg-background">
            <Header title={party.room ? "Watch party" : ""}/>
            {party.room ? (
                <ScrollView contentContainerClassName="pb-10">
                    <InParty/>
                </ScrollView>
            ) : <NotInParty/>}
        </SafeAreaView>
    );
}
