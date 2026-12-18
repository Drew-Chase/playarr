// What the TV's Watch Together screens share: faces, the room's state in
// words, the player's sync states, the party's join link (for its QR code),
// who is in the party, and its invite: the code in large type beside a QR
// code. A TV has no camera, so it invites rather than scans: the phone app
// opens the link from its camera and joins with the code.
import {Image, Text, View} from "react-native";
import type {WatchRoom} from "@playarr/core";
import type {SyncState} from "@playarr/player-native";
import {colors} from "@playarr/theme";
import {Chip, QrCode} from "@playarr/ui-native";
import {textStyle} from "../Page";
import {Row} from "../library/ui";

/** The link in the invite's QR code: the phone app's party screen, joining with the code when the room has one. */
export function partyLink(room: WatchRoom): string {
    return room.invite_code ? `playarr://party?code=${encodeURIComponent(room.invite_code)}` : "playarr://party";
}

/** What the room is doing, in words. */
export const ROOM_STATUS: Record<string, string> = {
    idle: "Nothing playing yet",
    loading: "Getting everyone ready",
    watching: "Playing",
    paused: "Paused",
    buffering: "Waiting for someone to catch up",
};

/** The player's place in the party, as the phone's pill says it. */
export const SYNC: Record<SyncState, { text: string; color: string }> = {
    in_sync: {text: "In sync", color: colors.success.DEFAULT},
    syncing: {text: "Syncing", color: colors.warning.DEFAULT},
    waiting: {text: "Waiting for others", color: colors.warning.DEFAULT},
    disconnected: {text: "Reconnecting", color: colors.danger.DEFAULT},
};

export function Avatar({name, thumb, size = 40}: { name: string; thumb?: string; size?: number }) {
    return (
        <View className="rounded-full bg-default-200 items-center justify-center overflow-hidden" style={{width: size, height: size}}>
            {thumb ? <Image source={{uri: thumb}} style={{width: size, height: size}}/>
                : <Text className="text-foreground font-semibold" style={{fontSize: Math.max(14, size * 0.42)}}>{name.slice(0, 1).toUpperCase()}</Text>}
        </View>
    );
}

/**
 * Who is in the party: face, name, and whether they are loading or host.
 * There is nothing to do with a person, but in a side panel (`rows`) each
 * is a row that takes focus, so the D-pad scrolls a list longer than the panel.
 */
export function People({room, buffering, rows}: { room: WatchRoom; buffering: number[]; rows?: boolean }) {
    if (rows) {
        return (
            <>
                {room.participants.map(p => (
                    <Row key={p.user_id} title={p.username || "Guest"}
                         detail={[p.user_id === room.host_user_id ? "Host" : "", buffering.includes(p.user_id) ? "Loading" : ""].filter(Boolean).join(" · ") || undefined}
                         right={<Avatar name={p.username || "Guest"} thumb={p.thumb} size={32}/>}/>
                ))}
            </>
        );
    }
    return (
        <View className="gap-3">
            {room.participants.map(p => (
                <View key={p.user_id} className="flex-row items-center gap-3">
                    <Avatar name={p.username || "Guest"} thumb={p.thumb}/>
                    <Text className="flex-1 text-foreground" style={textStyle("body")} numberOfLines={1}>{p.username || "Guest"}</Text>
                    {buffering.includes(p.user_id) ? <Chip color="warning">Loading</Chip> : null}
                    {p.user_id === room.host_user_id ? <Chip color="primary">Host</Chip> : null}
                </View>
            ))}
            {!room.participants.length ? <Text className="text-default-500" style={textStyle("body")}>No one has joined yet.</Text> : null}
        </View>
    );
}

/**
 * The invite: a QR code of the party's link and, for a party with a code,
 * the code in large type for typing on the web, a phone or another TV.
 * `compact` is the side panel's: a smaller QR code beside the code, short enough to leave room for who is watching.
 */
export function Invite({room, compact}: { room: WatchRoom; compact?: boolean }) {
    const code = room.invite_code;
    const qr = <QrCode value={partyLink(room)} size={compact ? 136 : 200} accessibilityLabel="The watch party's join link as a QR code"/>;
    const words = (
        <View className="gap-2" style={{flex: 1}}>
            {code ? (
                <>
                    <Text className="text-default-500" style={textStyle(compact ? "meta" : "body")}>{compact ? "Scan, or enter the code" : "Scan with the Playarr phone app, or enter the code"}</Text>
                    {/* One line, smaller where the column is narrow (beside the QR code: about 240 dp on the screen at 960 dp, 140 in a panel) */}
                    <Text className="text-foreground font-bold" style={{fontSize: compact ? 32 : 40, lineHeight: compact ? 40 : 48, letterSpacing: compact ? 2 : 4}} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}
                          accessibilityLabel={`Invite code ${code.split("").join(" ")}`}>
                        {code}
                    </Text>
                    {compact ? null : <Text className="text-default-500" style={textStyle("meta")}>Under Watch together, on the web, a phone or a TV.</Text>}
                </>
            ) : (
                <>
                    <Text className="text-foreground font-semibold" style={textStyle(compact ? "body" : "h2")}>Open to everyone here</Text>
                    <Text className="text-default-500" style={textStyle(compact ? "meta" : "body")}>
                        {compact ? "Friends find it on their Home." : "Anyone on this server finds it under Watch together on Home. Scan with the Playarr phone app to open it there."}
                    </Text>
                </>
            )}
        </View>
    );
    return <View className={compact ? "flex-row items-center gap-4" : "flex-row items-center gap-6"}>{qr}{words}</View>;
}
