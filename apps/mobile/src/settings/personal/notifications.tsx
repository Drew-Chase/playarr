// Push notifications: whether this phone gets them, and which kinds this
// person wants, saved to the account so every phone follows. On Android each
// kind is also a channel in the system's own notification settings.
import {Linking, Platform, Pressable, Text, View} from "react-native";
import * as Application from "expo-application";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {PUSH_CATEGORIES, pushApi, type PushCategory, type PushCategoryKey, type PushPreferences} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, toast} from "@playarr/ui-native";
import {Empty} from "../../Page";
import {type PushStatus, usePush} from "../../push";
import {Divided, Section} from "../../server/ui";
import {useUser} from "@playarr/app-native";
import {errorText, Loading, Note, Screen, SwitchRow} from "./kit";

const QUERY_KEY = ["push-preferences"];

/** Android's notification settings for this app, where each kind's sound and style live; the app's page where that isn't offered. */
async function openNotificationSettings() {
    try {
        await Linking.sendIntent("android.settings.APP_NOTIFICATION_SETTINGS", [
            {key: "android.provider.extra.APP_PACKAGE", value: Application.applicationId ?? ""},
        ]);
    } catch {
        await Linking.openSettings();
    }
}

/** What to say about this phone, and the icon and colour to say it with. */
function describe(status: PushStatus): { icon: string; color: string; title: string; detail: string } {
    switch (status.state) {
        case "on":
            return {icon: "mdi:bell-ring-outline", color: colors.primary.DEFAULT, title: "This phone gets notifications", detail: "The kinds turned on below arrive here."};
        case "off":
            return {icon: "mdi:bell-off-outline", color: colors.default[500], title: "Off on this phone", detail: "Your other phones still get the kinds turned on below."};
        case "denied":
            return {icon: "mdi:bell-cancel-outline", color: colors.warning.DEFAULT, title: "Notifications are blocked",
                detail: `Allow notifications for Playarr in ${Platform.OS === "ios" ? "iOS" : "Android"} settings to get them on this phone.`};
        case "not-setup":
            return {icon: "mdi:bell-alert-outline", color: colors.default[500], title: "Push isn't set up in this build of the app",
                detail: "This build has no push service configured, so the server can't reach this phone. Official builds have it."};
        case "error":
            return {icon: "mdi:alert-circle-outline", color: colors.danger.DEFAULT, title: "Couldn't turn on notifications", detail: status.detail};
        default:
            return {icon: "mdi:bell-outline", color: colors.default[500], title: "Setting up notifications…", detail: "Registering this phone with the server."};
    }
}

function ThisPhone() {
    const {status, enabled, setEnabled, retry} = usePush();
    const d = describe(status);
    const rows = [
        <SwitchRow key="enabled" title="Notifications on this phone" detail="Only this phone; the kinds below are for your account."
                   value={enabled !== false} disabled={enabled === null} onChange={setEnabled}/>,
    ];
    if (enabled !== false) {
        rows.push(
            <View key="status" className="flex-row items-start gap-3 px-4 py-3">
                <Icon icon={d.icon} size={22} color={d.color}/>
                <View className="flex-1 gap-0.5">
                    <Text className="text-foreground text-sm font-medium">{d.title}</Text>
                    <Text className="text-default-500 text-xs" numberOfLines={4}>{d.detail}</Text>
                    {status.state === "denied" ? (
                        <View className="flex-row gap-2 pt-2">
                            <Button size="sm" color="primary" variant="flat" icon="mdi:cog-outline"
                                    onPress={() => void (Platform.OS === "android" ? openNotificationSettings() : Linking.openSettings())}>Open settings</Button>
                            <Button size="sm" variant="flat" onPress={retry}>Check again</Button>
                        </View>
                    ) : status.state === "error" ? (
                        <View className="flex-row pt-2"><Button size="sm" variant="flat" icon="mdi:refresh" onPress={retry}>Try again</Button></View>
                    ) : null}
                </View>
            </View>,
        );
    }
    if (Platform.OS === "android") {
        rows.push(
            <Pressable key="android" onPress={() => void openNotificationSettings()} accessibilityRole="button"
                       className="flex-row items-center gap-3 px-4 py-3 active:bg-white/5">
                <View className="flex-1 gap-0.5">
                    <Text className="text-foreground text-sm font-medium">Sound and more in Android settings</Text>
                    <Text className="text-default-500 text-xs">Each kind below is its own category there.</Text>
                </View>
                <Icon icon="mdi:open-in-new" size={18} color={colors.default[400]}/>
            </Pressable>,
        );
    }
    return (
        <Section title="This phone">
            <Divided>{rows}</Divided>
        </Section>
    );
}

function Kinds({title, list, onChange}: {
    title: string; list: PushCategory[]; onChange: (key: PushCategoryKey, on: boolean) => void;
}) {
    if (!list.length) return null;
    return (
        <Section title={title}>
            <Divided>{list.map(c => (
                <SwitchRow key={c.key} title={c.label} detail={c.description} value={c.enabled} onChange={on => onChange(c.key, on)}/>
            ))}</Divided>
        </Section>
    );
}

export default function Notifications() {
    const user = useUser();
    const qc = useQueryClient();
    const {status} = usePush();
    const {data, isLoading, error, refetch, isRefetching} = useQuery({queryKey: QUERY_KEY, queryFn: pushApi.preferences, enabled: !user.isGuest});
    const save = useMutation({
        mutationFn: pushApi.savePreferences,
        onMutate: changes => {
            const before = qc.getQueryData<PushPreferences>(QUERY_KEY);
            if (before) {
                qc.setQueryData<PushPreferences>(QUERY_KEY, {
                    categories: before.categories.map(c => (c.key in changes ? {...c, enabled: !!changes[c.key]} : c)),
                });
            }
            return {before};
        },
        onSuccess: next => qc.setQueryData(QUERY_KEY, next),
        onError: (e, _changes, ctx) => {
            if (ctx?.before) qc.setQueryData(QUERY_KEY, ctx.before);
            toast.error(`Could not save: ${errorText(e)}`);
        },
    });
    const test = useMutation({
        mutationFn: pushApi.test,
        onSuccess: ({devices}) => devices
            ? toast.success(`Sent to ${devices} ${devices === 1 ? "device" : "devices"}`)
            : toast.error("None of your devices gets notifications yet"),
        onError: e => toast.error(errorText(e)),
    });

    if (user.isGuest) {
        return <Empty title="Guests don't get notifications" text="Sign in with your own Plex account to get them."/>;
    }
    const forServer = new Set(PUSH_CATEGORIES.filter(c => c.permission).map(c => c.key));
    const categories = data?.categories ?? [];
    const change = (key: PushCategoryKey, on: boolean) => save.mutate({[key]: on});
    return (
        <Screen refreshing={isRefetching} onRefresh={() => void refetch()}>
            <ThisPhone/>
            {isLoading ? <Loading/> : error ? (
                <Text className="text-danger text-sm px-5">{errorText(error)}</Text>
            ) : (
                <>
                    <Kinds title="For you" list={categories.filter(c => !forServer.has(c.key))} onChange={change}/>
                    <Kinds title="Running the server" list={categories.filter(c => forServer.has(c.key))} onChange={change}/>
                    <Note>Saved to your account, so these apply on every phone and tablet you sign in with.</Note>
                </>
            )}
            <View className="px-4">
                <Button variant="flat" icon="mdi:bell-ring-outline" isLoading={test.isPending} isDisabled={status.state === "unsupported"}
                        onPress={() => test.mutate()}>Send a test</Button>
            </View>
        </Screen>
    );
}
