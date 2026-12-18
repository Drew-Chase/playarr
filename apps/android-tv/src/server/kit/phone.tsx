// "Edit on your phone": typing a 40-character API key or a script with a
// remote is slow, so long text fields offer a QR code of the same setting's
// web page (the server's address + the web route, such as /server/sonarr).
// The phone's camera opens it in the browser, signed in as usual there.
import {useState} from "react";
import {Text, View} from "react-native";
import {colors} from "@playarr/theme";
import {Dialog, QrCode} from "@playarr/ui-native";
import {useSession} from "@playarr/app-native";
import {textStyle} from "../../Page";
import {useHubSection} from "../context";
import {Row} from "./rows";

/**
 * The web address of a page on this server: `path` (such as "/server/plex"),
 * or by default the open section's (its webPath, else /server/<key>). Null
 * when signed out.
 */
export function useWebUrl(path?: string): string | null {
    const {state} = useSession();
    const hub = useHubSection();
    if (state.status !== "signed-in" && state.status !== "signed-out") return null;
    const route = path ?? hub?.section.webPath ?? (hub ? `/server/${hub.section.key}` : "/");
    return `${state.server.url.replace(/\/+$/, "")}${route.startsWith("/") ? route : `/${route}`}`;
}

/** The QR code of a web page with a short explanation beside it, drawn in place (inside a dialog or a group). */
export function EditOnPhone({path, what, size = 168}: {
    /** The web route; the open section's page by default. */
    path?: string;
    /** What is edited there, for the sentence: "the API key". */
    what?: string;
    size?: number;
}) {
    const url = useWebUrl(path);
    if (!url) return null;
    return (
        <View className="flex-row items-center gap-5">
            <View style={{padding: 6, borderRadius: 12, backgroundColor: colors.content2}}>
                <QrCode value={url} size={size} accessibilityLabel={`QR code of ${url}`}/>
            </View>
            <View className="flex-1 gap-2">
                <Text className="text-foreground font-semibold" style={textStyle("body")}>Scan with your phone's camera</Text>
                <Text className="text-default-500" style={textStyle("meta")}>
                    {`It opens this page of Playarr on the web, where ${what ?? "it"} is quicker to type or paste. Changes there show here once saved.`}
                </Text>
                <Text className="text-default-400" style={textStyle("meta")} numberOfLines={2}>{url}</Text>
            </View>
        </View>
    );
}

/** EditOnPhone in a centred dialog; Back or Close returns. */
export function EditOnPhoneDialog({isOpen, onClose, title = "Edit on your phone", path, what}: {
    isOpen: boolean;
    onClose: () => void;
    title?: string;
    path?: string;
    what?: string;
}) {
    return (
        <Dialog isOpen={isOpen} onClose={onClose} title={title}>
            <EditOnPhone path={path} what={what}/>
        </Dialog>
    );
}

/** A row "Edit on your phone" that opens the QR code of this section's (or `path`'s) web page. */
export function EditOnPhoneRow({path, what, label = "Edit on your phone", detail}: { path?: string; what?: string; label?: string; detail?: string }) {
    const [open, setOpen] = useState(false);
    return (
        <>
            <Row label={label} icon="mdi:qrcode" detail={detail ?? "Show a QR code of this page on the web, for typing with a phone"}
                 onPress={() => setOpen(true)}/>
            <EditOnPhoneDialog isOpen={open} onClose={() => setOpen(false)} path={path} what={what}/>
        </>
    );
}
