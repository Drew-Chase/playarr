// Scan a Playarr QR code: the web UI's "Connect an app" code (signs this
// phone in) or a TV's pairing code (opens the approval screen). The camera
// fills the screen with a frame to aim at, as scanners in other apps do,
// with the torch and typing the code as ways out when scanning won't work.
//
// A full-screen modal rather than a route: a route open in every sign-in
// state would be where Expo Router falls back to when a guarded screen is
// asked for, and the app would start on the camera.
import {useCallback, useEffect, useRef, useState} from "react";
import {ActivityIndicator, Linking, Modal, Text, useWindowDimensions, View} from "react-native";
import {useRouter} from "expo-router";
import {CameraView, useCameraPermissions} from "expo-camera";
import * as Haptics from "expo-haptics";
import {StatusBar} from "expo-status-bar";
import {useSafeAreaInsets} from "react-native-safe-area-context";
import {parseScannedLink} from "@playarr/core";
import {colors} from "@playarr/theme";
import {Button, Icon, toast} from "@playarr/ui-native";
import {useConnectCode, useSession} from "@playarr/app-native";

/** How long a code that was rejected is ignored, so it isn't read again at once. */
const RETRY_MS = 2500;

function Corners({size}: { size: number }) {
    const arm = 36, line = 4;
    const corner = (style: object) => (
        <View style={[{position: "absolute", width: arm, height: arm, borderColor: "white"}, style]}/>
    );
    return (
        <View style={{width: size, height: size}} pointerEvents="none">
            {corner({top: 0, left: 0, borderTopWidth: line, borderLeftWidth: line, borderTopLeftRadius: 16})}
            {corner({top: 0, right: 0, borderTopWidth: line, borderRightWidth: line, borderTopRightRadius: 16})}
            {corner({bottom: 0, left: 0, borderBottomWidth: line, borderLeftWidth: line, borderBottomLeftRadius: 16})}
            {corner({bottom: 0, right: 0, borderBottomWidth: line, borderRightWidth: line, borderBottomRightRadius: 16})}
        </View>
    );
}

function Camera({onClose, onPair, onTypeCode}: { onClose: () => void; onPair: (target: PairTarget) => void; onTypeCode?: () => void }) {
    const insets = useSafeAreaInsets();
    const {width} = useWindowDimensions();
    const {state} = useSession();
    const signedIn = state.status === "signed-in";
    const [permission, requestPermission] = useCameraPermissions();
    const [torch, setTorch] = useState(false);
    const {connect, busy} = useConnectCode();
    // The camera reports the same code many times a second
    const ignore = useRef<{ text: string; until: number } | null>(null);
    const handling = useRef(false);
    // Toasts show under a modal, so the scanner says what went wrong itself
    const [message, setMessage] = useState<string>();
    useEffect(() => {
        if (!message) return;
        const t = setTimeout(() => setMessage(undefined), 5000);
        return () => clearTimeout(t);
    }, [message]);

    const onScanned = useCallback(async (text: string) => {
        if (handling.current) return;
        const skip = ignore.current;
        if (skip && skip.text === text && Date.now() < skip.until) return;
        handling.current = true;
        const reject = (message: string) => {
            setMessage(message);
            ignore.current = {text, until: Date.now() + RETRY_MS};
        };
        try {
            const link = parseScannedLink(text);
            void Haptics.notificationAsync(link ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning);
            if (!link) {
                reject("That isn't a Playarr code. Scan the one Playarr shows on a TV or in Settings.");
            } else if (link.kind === "pair" || link.kind === "tv") {
                if (!signedIn) reject("Sign in first, then scan the TV's code.");
                else onPair(link.kind === "pair" ? {code: link.code} : {tv: link.tv, key: link.key});
            } else if (signedIn) {
                reject("This phone is already signed in. Sign out first to connect it as someone else.");
            } else {
                try {
                    await connect(link.server, link.code);
                    toast.success("Connected");
                    onClose();
                } catch (e) {
                    reject(e instanceof Error ? e.message : String(e));
                }
            }
        } finally {
            handling.current = false;
        }
    }, [signedIn, onPair, onClose, connect]);

    if (!permission) return <View className="flex-1 bg-black"/>;

    if (!permission.granted) {
        return (
            <View className="flex-1 bg-background items-center justify-center gap-4 px-8" style={{paddingTop: insets.top}}>
                <View className="w-16 h-16 rounded-large bg-primary/15 items-center justify-center">
                    <Icon icon="mdi:camera-outline" size={34} color={colors.primary.DEFAULT}/>
                </View>
                <Text className="text-foreground text-xl font-bold text-center">Use the camera to scan</Text>
                <Text className="text-default-500 text-sm text-center">
                    Playarr uses the camera only to read the QR codes it shows on TVs and in Settings.
                </Text>
                {permission.canAskAgain ? (
                    <Button color="primary" icon="mdi:camera" onPress={() => void requestPermission()}>Allow the camera</Button>
                ) : (
                    <Button color="primary" icon="mdi:cog-outline" onPress={() => void Linking.openSettings()}>Open settings</Button>
                )}
                <Button variant="light" onPress={onClose}>Not now</Button>
            </View>
        );
    }

    const frame = Math.min(width - 80, 280);
    return (
        <View className="flex-1 bg-black">
            <StatusBar style="light"/>
            <CameraView style={{flex: 1}} facing="back" enableTorch={torch}
                        barcodeScannerSettings={{barcodeTypes: ["qr"]}}
                        onBarcodeScanned={busy ? undefined : r => void onScanned(r.data)}/>

            {/* The frame to aim at, and what to aim at */}
            <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
                <Corners size={frame}/>
                <View className="mt-8 rounded-full bg-black/60 px-4 py-2">
                    <Text className="text-white text-sm text-center">
                        {signedIn ? "Point at the QR code on the TV" : "Point at the QR code in Playarr's Settings"}
                    </Text>
                </View>
            </View>

            {busy ? (
                <View className="absolute inset-0 items-center justify-center bg-black/60 gap-3">
                    <ActivityIndicator size="large" color={colors.primary.DEFAULT}/>
                    <Text className="text-white text-base">Connecting…</Text>
                </View>
            ) : null}

            {message ? (
                <View className="absolute left-4 right-4 flex-row items-start gap-3 rounded-large bg-content1 border border-danger/40 px-4 py-3"
                      style={{top: insets.top + 72}} accessibilityLiveRegion="polite">
                    <Icon icon="mdi:alert-circle-outline" size={20} color={colors.danger.DEFAULT}/>
                    <Text className="flex-1 text-foreground text-sm">{message}</Text>
                </View>
            ) : null}

            <View className="absolute left-4 right-4 flex-row items-center justify-between" style={{top: insets.top + 12}}>
                <Button variant="flat" pill icon="mdi:close" accessibilityLabel="Close" onPress={onClose}/>
                {/* On a pill, so it reads over a bright picture */}
                <View className="rounded-full bg-black/60 px-4 py-1.5">
                    <Text className="text-white text-base font-semibold">Scan QR code</Text>
                </View>
                <Button variant="flat" pill icon={torch ? "mdi:flashlight" : "mdi:flashlight-off"}
                        accessibilityLabel={torch ? "Turn the light off" : "Turn the light on"} onPress={() => setTorch(t => !t)}/>
            </View>

            {signedIn && onTypeCode ? (
                <View className="absolute left-0 right-0 items-center" style={{bottom: insets.bottom + 32}}>
                    <Button variant="flat" icon="mdi:keyboard-outline" onPress={onTypeCode}>Type the TV's code</Button>
                </View>
            ) : null}
        </View>
    );
}

/**
 * The scanner over the current screen. A TV's code goes to `onPair`, or to
 * the approval screen when there is none; a connect code signs in and closes.
 */
/** A TV to approve: by its pairing code, or (one with no server yet) by its setup address and key. */
export type PairTarget = { code: string } | { tv: string; key: string };

export function Scanner({visible, onClose, onPair, onTypeCode}: {
    visible: boolean;
    onClose: () => void;
    onPair?: (target: PairTarget) => void;
    /** Offer typing the TV's code instead; leaves it out when missing. */
    onTypeCode?: () => void;
}) {
    const router = useRouter();
    const pair = useCallback((target: PairTarget) => {
        onClose();
        if (onPair) onPair(target);
        else router.push({pathname: "/pair", params: target});
    }, [onClose, onPair, router]);
    return (
        <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
            {visible ? <Camera onClose={onClose} onPair={pair} onTypeCode={onTypeCode}/> : null}
        </Modal>
    );
}
