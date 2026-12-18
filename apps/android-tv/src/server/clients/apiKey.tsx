// An API key other apps use for Playarr (the downloader's SABnzbd API, the
// Newznab indexer), the phone's ApiKey (apps/mobile/src/settings/clients/kit.tsx):
// hidden until asked for, then shown in large type to copy by hand, with Edit
// on your phone for copying it there instead. Making a new one asks first,
// since every app using the old one stops working.
import {useState} from "react";
import {Text, View} from "react-native";
import {useMutation} from "@tanstack/react-query";
import {Dialog, toast} from "@playarr/ui-native";
import {textStyle} from "../../Page";
import {EditOnPhone, Row, useConfirm} from "../kit";

type KeyReply = { api_key: string };

/** Two rows: Show the key (in a dialog), and Make a new key (asks first). */
export function ApiKeyRows({reveal: read, regenerate, onRegenerated, what}: {
    reveal: () => Promise<KeyReply>;
    regenerate: () => Promise<KeyReply>;
    onRegenerated: () => void;
    /** Who uses it: "Sonarr and Radarr". */
    what: string;
}) {
    const confirm = useConfirm();
    const [key, setKey] = useState<string | null>(null);
    const [shown, setShown] = useState(false);
    const onError = (e: Error) => toast.error(e.message);
    const reveal = useMutation({
        mutationFn: read,
        onSuccess: r => {
            setKey(r.api_key);
            setShown(true);
        },
        onError,
    });
    const regen = useMutation({
        mutationFn: regenerate,
        onSuccess: r => {
            setKey(r.api_key);
            setShown(true);
            onRegenerated();
        },
        onError,
    });
    return (
        <>
            <Row label="API key" icon="mdi:key-outline" value={key ? "Shown" : "••••••••"} detail="Shown in large type to copy by hand, or on your phone"
                 onPress={() => (key ? setShown(true) : !reveal.isPending && reveal.mutate())}/>
            <Row label="Make a new key" icon="mdi:key-change" danger chevron={false} detail={`${what} using the current key stop working until they get the new one.`}
                 onPress={() => confirm.ask({
                     title: "Make a new API key?", message: `${what} using the current key stop working until they get the new one.`,
                     confirmLabel: "Make a new key", onConfirm: () => regen.mutate(),
                 })}/>
            <Dialog isOpen={shown && !!key} onClose={() => setShown(false)} title="API key">
                <View className="rounded-medium bg-content2 px-4 py-3">
                    <Text className="text-foreground" style={[textStyle("h2"), {fontFamily: "monospace"}]} selectable>{key}</Text>
                </View>
                <EditOnPhone what="the key"/>
            </Dialog>
            {confirm.dialog}
        </>
    );
}
