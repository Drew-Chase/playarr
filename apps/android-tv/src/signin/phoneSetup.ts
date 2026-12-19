// Setting this TV up from the phone app, with no address to type. While the
// connect screen shows, the TV listens on its network address (the native
// SetupServer module) and shows a QR code of
//   playarr://pair?tv=<address:port>&key=<one-time key>
// The phone app (signed in) scans it and POSTs {key, server} to /setup: the
// server it uses itself. The TV checks the key, connects to that server, goes
// on to /sign-in, and answers with the pairing code that screen gets, which
// the phone then approves on the server (its /pair screen). The TV's token
// comes from the server, as with any pairing: nothing secret crosses between
// the two, and only someone who can see the TV's screen has the key.
import {useCallback, useEffect, useRef, useState} from "react";
import {checkServer, useSession} from "@playarr/app-native";
import {SetupServer, type SetupRequest} from "../../modules/setup-server";

/** How long the phone waits for the sign-in screen's pairing code. */
const CODE_WAIT_MS = 30_000;

// The sign-in screen's current pairing code, for the request waiting on it
let latestCode: { server: string; code: string } | null = null;
const waiters = new Set<() => void>();

/** Called by the sign-in screen with each pairing code it shows. */
export function publishPairCode(server: string, code: string) {
    latestCode = {server, code};
    for (const wake of [...waiters]) wake();
}

function waitForCode(server: string): Promise<string> {
    return new Promise((resolve, reject) => {
        const check = () => {
            if (latestCode?.server !== server) return false;
            done();
            resolve(latestCode.code);
            return true;
        };
        const timer = setTimeout(() => {
            done();
            reject(new Error("The TV didn't get a pairing code from the server. Try again."));
        }, CODE_WAIT_MS);
        const done = () => {
            clearTimeout(timer);
            waiters.delete(wake);
        };
        const wake = () => void check();
        if (check()) return;
        waiters.add(wake);
    });
}

function parse(body: string): { key?: unknown; server?: unknown } {
    try {
        const v = JSON.parse(body);
        return v && typeof v === "object" ? v : {};
    } catch {
        return {};
    }
}

/**
 * The QR code's link while this screen shows (null until listening, and when
 * the TV has no network or the build lacks the module), and whether a phone
 * is setting it up right now. `onChosen` runs once the phone's server is
 * chosen, to go on to /sign-in.
 */
export function usePhoneSetup(enabled: boolean, onChosen: () => void) {
    const {chooseServer, device} = useSession();
    const [link, setLink] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string>();
    const busyRef = useRef(false);
    const chosen = useRef(onChosen);
    chosen.current = onChosen;

    const handle = useCallback(async (req: SetupRequest, key: string) => {
        const reply = (status: number, body: object) => SetupServer?.respond(req.id, status, JSON.stringify(body));
        if (req.method !== "POST" || req.path.split("?")[0] !== "/setup") return reply(404, {error: "Not found"});
        const {key: given, server} = parse(req.body);
        if (given !== key) return reply(403, {error: "That code is out of date. Scan the TV's QR code again."});
        if (typeof server !== "string" || !server.trim()) return reply(400, {error: "No server was sent."});
        if (busyRef.current) return reply(409, {error: "Another phone is setting up this TV."});
        busyRef.current = true;
        setBusy(true);
        setError(undefined);
        try {
            const checked = await checkServer(server, undefined, device.noun);
            // A code from before belongs to another attempt
            latestCode = null;
            await chooseServer(checked);
            chosen.current();
            const code = await waitForCode(checked.url);
            reply(200, {code, name: device.name});
        } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            setError(message);
            reply(502, {error: `The TV couldn't connect to your server: ${message}`});
        } finally {
            busyRef.current = false;
            setBusy(false);
        }
    }, [chooseServer, device]);
    // Choosing the server changes the session (and so handle): the server keeps running, with the same key
    const handleRef = useRef(handle);
    handleRef.current = handle;

    useEffect(() => {
        if (!enabled || !SetupServer) return;
        const server = SetupServer;
        let live = true;
        let key = "";
        const sub = server.addListener("onRequest", req => void handleRef.current(req, key));
        let port = 0;
        const show = (host: string | null) => setLink(host ? `playarr://pair?tv=${host}:${port}&key=${key}` : null);
        server.start().then(r => {
            if (!live) return;
            key = r.key;
            port = r.port;
            show(r.host);
        }).catch(() => live && setLink(null));
        // The address can change while the screen waits (Wi-Fi joins late, or a new network)
        const timer = setInterval(() => {
            if (port) show(server.address());
        }, 5000);
        return () => {
            live = false;
            clearInterval(timer);
            sub.remove();
            server.stop();
            setLink(null);
        };
    }, [enabled]);

    return {link, busy, error};
}
