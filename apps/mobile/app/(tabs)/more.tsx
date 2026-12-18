// More: libraries and playlists, then your account and the server.
import {type ReactNode, useState} from "react";
import {Pressable, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {useLibraries} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Card, Icon} from "@playarr/ui-native";
import {Page} from "../../src/Page";
import {Scanner} from "../../src/Scanner";
import {useCan, useSession, useUser} from "../../src/session";
import type {AppSection} from "../../src/sections";
import {SERVER_SECTIONS} from "../../src/server/sections";
import {SETTINGS_SECTIONS} from "../../src/settings/sections";

/** Sections by their group, in the order the groups first appear. */
function groups(sections: AppSection[]): [string, AppSection[]][] {
    const out = new Map<string, AppSection[]>();
    for (const s of sections) out.set(s.group, [...out.get(s.group) ?? [], s]);
    return [...out];
}

function Row({icon, title, detail, onPress}: { icon: string; title: string; detail?: string; onPress: () => void }) {
    return (
        <Pressable onPress={onPress} accessibilityRole="button" className="flex-row items-center gap-3 px-4 py-3 active:bg-content2">
            <Icon icon={icon} size={22} color={colors.default[500]}/>
            <Text className="flex-1 text-foreground text-base">{title}</Text>
            {detail ? <Text className="text-default-500 text-sm">{detail}</Text> : null}
            <Icon icon="mdi:chevron-right" size={20} color={colors.default[400]}/>
        </Pressable>
    );
}

function Group({title, children}: { title: string; children: ReactNode }) {
    return (
        <View className="gap-1">
            <Text className="text-default-500 text-xs font-semibold uppercase px-5">{title}</Text>
            <View className="bg-content1 rounded-large overflow-hidden mx-4 border border-divider">{children}</View>
        </View>
    );
}

export default function MoreScreen() {
    const router = useRouter();
    const [scanning, setScanning] = useState(false);
    const user = useUser();
    const can = useCan();
    const status = can("dashboard.view"), downloads = can("activity.view");
    const allowed = (s: AppSection) => s.permission === null || can(s.permission);
    const {data: libraries} = useLibraries();
    const {state, signOut, forgetServer} = useSession();
    const server = state.status === "signed-in" ? state.server : null;
    return (
        <Page title="More">
            <View className="gap-5">
                {libraries?.length ? (
                    <Group title="Libraries">
                        {libraries.map(l => (
                            <Row key={l.key} icon={l.type === "show" ? "mdi:television-classic" : "mdi:movie-open"} title={l.title}
                                 onPress={() => router.push({pathname: "/library/[key]", params: {key: l.key, title: l.title}})}/>
                        ))}
                    </Group>
                ) : null}
                <Group title="Lists">
                    <Row icon="mdi:movie-open-plus" title="Requests" onPress={() => router.push("/requests")}/>
                    <Row icon="mdi:calendar-month" title="Calendar" onPress={() => router.push("/calendar")}/>
                    {user.isGuest ? null : <Row icon="mdi:bookmark-multiple" title="Watchlist" onPress={() => router.push("/watchlist")}/>}
                    <Row icon="mdi:playlist-play" title="Playlists" onPress={() => router.push("/playlists")}/>
                    <Row icon="mdi:account-group" title="Watch together" onPress={() => router.push("/party")}/>
                </Group>
                <Group title="Devices">
                    <Row icon="mdi:television-play" title="Sign in a TV" onPress={() => setScanning(true)}/>
                </Group>
                {status || downloads ? (
                    <Group title="Server">
                        {status ? <Row icon="mdi:heart-pulse" title="Status" onPress={() => router.push({pathname: "/server", params: {tab: "status"}})}/> : null}
                        {downloads ? <Row icon="mdi:download" title="Downloads" onPress={() => router.push({pathname: "/server", params: {tab: "downloads"}})}/> : null}
                    </Group>
                ) : null}
                {groups(SERVER_SECTIONS.filter(allowed)).map(([group, list]) => (
                    <Group key={`server-${group}`} title={group}>
                        {list.map(s => <Row key={s.key} icon={s.icon} title={s.title}
                                            onPress={() => router.push({pathname: "/status/[section]", params: {section: s.key}})}/>)}
                    </Group>
                ))}
                {groups(SETTINGS_SECTIONS.filter(allowed)).map(([group, list]) => (
                    <Group key={`settings-${group}`} title={group}>
                        {list.map(s => <Row key={s.key} icon={s.icon} title={s.title}
                                            onPress={() => router.push({pathname: "/settings/[section]", params: {section: s.key}})}/>)}
                    </Group>
                ))}
                <View className="px-4">
                    <Card title={user.title} description={server ? `${server.name ?? "Playarr"} · ${server.url}` : undefined}>
                        <View className="flex-row flex-wrap gap-2">
                            <Button variant="flat" icon="mdi:logout" onPress={() => void signOut()}>Sign out</Button>
                            <Button variant="flat" icon="mdi:server-network" onPress={() => void forgetServer()}>Switch server</Button>
                        </View>
                    </Card>
                </View>
                {server?.version ? <Text className="text-default-500 text-xs px-5">Playarr {server.version}</Text> : null}
            </View>
            <Scanner visible={scanning} onClose={() => setScanning(false)}
                     onTypeCode={() => {
                         setScanning(false);
                         router.push("/pair");
                     }}/>
        </Page>
    );
}
