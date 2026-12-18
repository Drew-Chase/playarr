// Devices: apps and TVs signed in to the account, with a way to sign one out
// and to pair a TV. Whoever may manage users sees everyone's; whoever may
// change settings also says how apps find this server.
import {useEffect, useState} from "react";
import {Alert, Switch, Text, View} from "react-native";
import {useRouter} from "expo-router";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {connectApi, type Device, devicesApi, platformIcon, platformName} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Chip, Icon, Input, toast} from "@playarr/ui-native";
import {Scanner} from "../../Scanner";
import {useCan, useSession} from "@playarr/app-native";
import {ago, Divided, Section} from "../../server/ui";
import {errorText, Loading, Note, Screen, SwitchRow} from "./kit";

/** Seen within the last few minutes counts as now. */
const ACTIVE_MS = 5 * 60_000;

function DeviceRow({device, everyone, signingOut, onSignOut}: { device: Device; everyone: boolean; signingOut: boolean; onSignOut: () => void }) {
    const active = Date.now() - device.lastSeen < ACTIVE_MS;
    return (
        <View className="flex-row items-center gap-3 px-4 py-3">
            <View className="w-10 h-10 rounded-large bg-default-100 items-center justify-center">
                <Icon icon={platformIcon(device.platform)} size={20} color={colors.default[500]}/>
            </View>
            <View className="flex-1 gap-0.5">
                <View className="flex-row items-center gap-2">
                    <Text className="text-foreground text-sm font-medium shrink" numberOfLines={1}>{device.name}</Text>
                    {device.current ? <Chip color="primary">This phone</Chip> : null}
                </View>
                <Text className="text-default-500 text-xs" numberOfLines={2}>
                    {platformName(device.platform)} · {active ? "Active now" : `Last seen ${ago(device.lastSeen / 1000)}`}
                    {everyone ? ` · ${device.userTitle ?? `User ${device.userId}`}` : ""}
                </Text>
                <Text className="text-default-500 text-xs">Signed in {ago(device.createdAt / 1000)}</Text>
            </View>
            <Button size="sm" variant="flat" color="danger" icon="mdi:logout" isLoading={signingOut} onPress={onSignOut}>Sign out</Button>
        </View>
    );
}

/** How apps find this server: announced on the network, and an address for away from home. */
function Finding() {
    const qc = useQueryClient();
    const {data} = useQuery({queryKey: ["apps-settings"], queryFn: connectApi.settings});
    const save = useMutation({
        mutationFn: connectApi.saveSettings,
        onSuccess: next => {
            toast.success("Saved");
            qc.setQueryData(["apps-settings"], next);
        },
        onError: e => toast.error(errorText(e)),
    });
    const [publicUrl, setPublicUrl] = useState("");
    useEffect(() => {
        if (data) setPublicUrl(data.publicUrl);
    }, [data]);
    if (!data) return null;
    return (
        <>
            <Section title="Finding this server">
                <Divided>{[
                    <SwitchRow key="announce" title="Show up on the home network" detail="Apps on the same Wi-Fi list this server without typing its address."
                               value={data.announce} disabled={save.isPending} onChange={announce => save.mutate({...data, announce})}/>,
                    <View key="url" className="px-4 py-3 gap-2">
                        <Input label="Address away from home" placeholder="https://playarr.example.com" value={publicUrl} onChangeText={setPublicUrl}
                               autoCapitalize="none" autoCorrect={false} keyboardType="url"
                               description="Put in the QR code beside the home address, for phones away from home."/>
                        <View className="flex-row justify-end">
                            <Button size="sm" color="primary" isDisabled={publicUrl.trim() === data.publicUrl} isLoading={save.isPending}
                                    onPress={() => save.mutate({...data, publicUrl: publicUrl.trim()})}>Save</Button>
                        </View>
                    </View>,
                ]}</Divided>
            </Section>
        </>
    );
}

export default function Devices() {
    const router = useRouter();
    const qc = useQueryClient();
    const can = useCan();
    const {signOut} = useSession();
    const [everyone, setEveryone] = useState(false);
    const [scanning, setScanning] = useState(false);
    const showAll = everyone && can("users.manage");
    const {data, isLoading, error, refetch, isRefetching} = useQuery({queryKey: ["devices", showAll], queryFn: () => devicesApi.list(showAll)});
    const remove = useMutation({
        mutationFn: devicesApi.remove,
        onSuccess: () => {
            toast.success("Signed out");
            return qc.invalidateQueries({queryKey: ["devices"]});
        },
        onError: e => toast.error(errorText(e)),
    });

    const confirm = (d: Device) => Alert.alert(
        `Sign out ${d.name}?`,
        d.current
            ? "This phone signs out of Playarr and asks for a sign-in again."
            : `The ${platformName(d.platform)} device stops working with Playarr at once, including anything it's playing. It can be signed in again later.`,
        [
            {text: "Cancel", style: "cancel"},
            {text: "Sign out", style: "destructive", onPress: () => d.current ? void signOut() : remove.mutate(d.id)},
        ],
    );

    return (
        <Screen refreshing={isRefetching} onRefresh={() => void refetch()}>
            <Section title={showAll ? "Everyone's devices" : "Your devices"}
                     right={can("users.manage") ? (
                         <View className="flex-row items-center gap-2">
                             <Text className="text-default-500 text-xs">Everyone</Text>
                             <Switch value={everyone} onValueChange={setEveryone} trackColor={{true: colors.primary.DEFAULT}} accessibilityLabel="Show everyone's devices"/>
                         </View>
                     ) : undefined}>
                {isLoading ? <Loading/> : error ? (
                    <Text className="text-danger text-sm px-4 py-4">{errorText(error)}</Text>
                ) : !data?.length ? (
                    <View className="items-center gap-2 px-6 py-8">
                        <Icon icon="mdi:devices" size={36} color={colors.default[500]}/>
                        <Text className="text-foreground text-sm font-medium">No apps or TVs are signed in</Text>
                        <Text className="text-default-500 text-xs text-center">Scan the code a TV shows to pair it with your account.</Text>
                    </View>
                ) : (
                    <Divided>{data.map(d => (
                        <DeviceRow key={d.id} device={d} everyone={showAll} signingOut={remove.isPending && remove.variables === d.id} onSignOut={() => confirm(d)}/>
                    ))}</Divided>
                )}
            </Section>
            <Note>Apps and TVs signed in to Playarr. Browsers use their own sign-in and aren't listed.</Note>
            <View className="px-4">
                <Button color="primary" icon="mdi:qrcode-scan" onPress={() => setScanning(true)}>Pair a TV</Button>
            </View>
            {can("settings.manage") ? <Finding/> : null}
            <Scanner visible={scanning} onClose={() => setScanning(false)}
                     onTypeCode={() => {
                         setScanning(false);
                         router.push("/pair");
                     }}/>
        </Screen>
    );
}
