// Playarr servers on the local network. The server announces itself over
// mDNS / DNS-SD as `_playarr._tcp` (src-actix/discovery.rs) with its version
// and API level in the TXT record; this lists what answers while the screen
// is open.
import {useEffect, useState} from "react";
import {Platform} from "react-native";
import Zeroconf, {type Service} from "react-native-zeroconf";
import {APP_API_LEVEL} from "./servers";

export interface NearbyServer {
    /** The service name: the server's name. */
    name: string;
    url: string;
    version?: string;
    /** Older than this app can use. */
    tooOld: boolean;
}

function toServer(s: Service): NearbyServer | null {
    const ip = s.ipv4?.[0] ?? s.addresses?.find(a => !a.includes(":"));
    if (!ip || !s.port) return null;
    const level = Number(s.txt?.apiLevel ?? 0);
    return {name: s.name, url: `http://${ip}:${s.port}`, version: s.txt?.version, tooOld: level < APP_API_LEVEL};
}

/** Servers found so far, and whether it is still looking. */
export function useNearbyServers(enabled = true) {
    const [servers, setServers] = useState<NearbyServer[]>([]);
    const [scanning, setScanning] = useState(false);
    useEffect(() => {
        if (!enabled || Platform.OS === "web") return;
        let zc: Zeroconf;
        try {
            zc = new Zeroconf();
        } catch {
            // Not in this build (Expo Go): typing the address still works
            return;
        }
        const found = new Map<string, NearbyServer>();
        const publish = () => setServers([...found.values()].sort((a, b) => a.name.localeCompare(b.name)));
        const subs = [
            zc.subscribe("start", () => setScanning(true)),
            zc.subscribe("stop", () => setScanning(false)),
            zc.subscribe("resolved", s => {
                const server = toServer(s);
                if (!server) return;
                found.set(s.name, server);
                publish();
            }),
            zc.subscribe("remove", name => {
                if (found.delete(name)) publish();
            }),
            zc.subscribe("error", () => setScanning(false)),
        ];
        zc.scan({type: "playarr", protocol: "tcp", domain: "local."});
        // Looking for a while is enough; a server that starts later shows up on the next visit
        const timer = setTimeout(() => zc.stop(), 30_000);
        return () => {
            clearTimeout(timer);
            subs.forEach(off => off());
            zc.stop();
            zc.removeDeviceListeners();
        };
    }, [enabled]);
    return {servers, scanning};
}
