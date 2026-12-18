// Devices on the TV, the phone's (apps/mobile/src/settings/personal/devices.tsx):
// apps and TVs signed in to the account (everyone's for people who manage
// users), each with its details and Sign out, which asks first; this TV is
// marked. People who change settings also set how apps find this server.
// Not here, by design: pairing another TV. That needs a camera or a code
// typed on a phone, so it stays in the phone app and on the web's /pair.
import {useState} from "react";
import {useMutation, useQuery, useQueryClient} from "@tanstack/react-query";
import {connectApi, type Device, devicesApi, platformIcon, platformName} from "@playarr/core";
import {toast} from "@playarr/ui-native";
import {ago, errorText, useCan, useSession} from "@playarr/app-native";
import {DetailsPanel, Empty, Failed, Group, ListRow, Loading, Note, SaveBar, SectionPage, TextRow, ToggleRow, useConfirm} from "../kit";

/** Seen within the last few minutes counts as now. */
const ACTIVE_MS = 5 * 60_000;

const seen = (d: Device) => (Date.now() - d.lastSeen < ACTIVE_MS ? "Active now" : `Last seen ${ago(d.lastSeen / 1000)}`);

/** How apps find this server: announced on the network, and an address for away from home (saved with Save, as on the phone). */
function Finding() {
    const qc = useQueryClient();
    const {data} = useQuery({queryKey: ["apps-settings"], queryFn: connectApi.settings});
    const save = useMutation({
        mutationFn: connectApi.saveSettings,
        onSuccess: (next, sent) => {
            toast.success("Saved");
            qc.setQueryData(["apps-settings"], next);
            // Only once the typed address is the one saved: the home-network switch saves the old address and keeps the typed one
            setPublicUrl(p => (p !== null && p.trim() === sent.publicUrl.trim() ? null : p));
        },
        onError: e => toast.error(errorText(e)),
    });
    // The address being edited; null while it is the saved one
    const [publicUrl, setPublicUrl] = useState<string | null>(null);
    if (!data) return null;
    const draft = publicUrl ?? data.publicUrl;
    const dirty = publicUrl !== null && publicUrl.trim() !== data.publicUrl;
    return (
        <>
            <Group title="Finding this server">
                <ToggleRow label="Show up on the home network" detail="Apps on the same Wi-Fi list this server without typing its address."
                           value={data.announce} disabled={save.isPending} onChange={announce => save.mutate({...data, announce})}/>
                <TextRow label="Address away from home" kind="url" value={draft} placeholder="https://playarr.example.com" empty="None"
                         detail="Put in the QR code beside the home address, for phones away from home." what="the address"
                         onChange={setPublicUrl}/>
            </Group>
            <SaveBar dirty={dirty} saving={save.isPending} onDiscard={() => setPublicUrl(null)}
                     onSave={() => save.mutate({...data, publicUrl: draft.trim()})}/>
        </>
    );
}

export default function Devices() {
    const qc = useQueryClient();
    const can = useCan();
    const {signOut} = useSession();
    const confirm = useConfirm();
    const [everyone, setEveryone] = useState(false);
    const [open, setOpen] = useState<Device | null>(null);
    const showAll = everyone && can("users.manage");
    const {data, isLoading, error, refetch} = useQuery({queryKey: ["devices", showAll], queryFn: () => devicesApi.list(showAll)});
    const remove = useMutation({
        mutationFn: devicesApi.remove,
        onSuccess: () => {
            toast.success("Signed out");
            return qc.invalidateQueries({queryKey: ["devices"]});
        },
        onError: e => toast.error(errorText(e)),
    });

    const askSignOut = (d: Device) => confirm.ask({
        title: d.current ? "Sign this TV out?" : `Sign out ${d.name}?`,
        message: d.current
            ? "This TV signs out of Playarr and shows its pairing code again."
            : `The ${platformName(d.platform)} device stops working with Playarr at once, including anything it's playing. It can be signed in again later.`,
        confirmLabel: "Sign out",
        onConfirm: () => (d.current ? void signOut() : remove.mutate(d.id)),
    });

    return (
        <SectionPage>
            {can("users.manage") ? (
                <Group>
                    <ToggleRow label="Everyone's devices" detail="Show the apps and TVs of every user, not only yours." value={everyone} onChange={setEveryone}/>
                </Group>
            ) : null}
            <Group title={showAll ? "Everyone's devices" : "Your devices"}>
                {isLoading ? <Loading/> : error ? (
                    <Failed title="The devices didn't load" error={error} onRetry={() => void refetch()}/>
                ) : !data?.length ? (
                    <Empty icon="mdi:devices" title="No apps or TVs are signed in"/>
                ) : data.map(d => (
                    <ListRow key={d.id} title={d.name} icon={platformIcon(d.platform)}
                             meta={[platformName(d.platform), seen(d), showAll ? d.userTitle ?? `User ${d.userId}` : null]}
                             status={d.current ? {label: "This TV", tone: "primary"} : undefined}
                             onPress={() => setOpen(d)}/>
                ))}
            </Group>
            <Note>Apps and TVs signed in to Playarr. Browsers use their own sign-in and aren't listed. To pair another TV, scan its code with the phone app or open /pair on the web.</Note>
            {can("settings.manage") ? <Finding/> : null}
            <DetailsPanel isOpen={!!open} onClose={() => setOpen(null)} title={open?.name ?? ""}
                          facts={open ? [
                              {label: "Kind", value: platformName(open.platform)},
                              {label: "Status", value: seen(open)},
                              {label: "Signed in", value: ago(open.createdAt / 1000)},
                              ...showAll || open.userTitle ? [{label: "Account", value: open.userTitle ?? `User ${open.userId}`}] : [],
                          ] : []}
                          actions={open ? [{
                              label: open.current ? "Sign this TV out" : "Sign out", icon: "mdi:logout", danger: true,
                              detail: open.current ? "Pair it again from the web or the phone app" : undefined,
                              onPress: () => {
                                  const d = open;
                                  setOpen(null);
                                  // After the panel has faded: its window still holds the keys while it goes
                                  setTimeout(() => askSignOut(d), 200);
                              },
                          }] : []}/>
            {confirm.dialog}
        </SectionPage>
    );
}
