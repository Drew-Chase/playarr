// Finding out whether an address is a Playarr server, from what /api/health
// says about itself.
import type {Server} from "./session";

/** The API level this app was built for; a server below it is too old. */
export const APP_API_LEVEL = 1;

interface Health {
    status?: string;
    product?: string;
    version?: string;
    apiLevel?: number;
    /** The oldest app level the server still works with. */
    minAppApiLevel?: number;
    name?: string;
}

/**
 * An address as typed, made usable: "192.168.1.10:3698" becomes
 * "http://192.168.1.10:3698", and a trailing slash or /api is dropped.
 */
export function normalizeAddress(input: string): string | null {
    let text = input.trim();
    if (!text) return null;
    if (!/^https?:\/\//i.test(text)) text = `http://${text}`;
    try {
        const url = new URL(text);
        const path = url.pathname.replace(/\/+$/, "").replace(/\/api$/, "");
        return `${url.protocol}//${url.host}${path}`;
    } catch {
        return null;
    }
}

/**
 * Ask an address whether it is a Playarr server this app can use. Throws a
 * message to show, naming this device as `noun` ("your phone", "this TV").
 */
export async function checkServer(address: string, timeoutMs = 6000, noun = "this device"): Promise<Server> {
    const url = normalizeAddress(address);
    if (!url) throw new Error("That doesn't look like an address.");
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), timeoutMs);
    let health: Health;
    const ours = new WeakSet<Error>();
    const own = (message: string) => {
        const err = new Error(message);
        ours.add(err);
        return err;
    };
    try {
        const res = await fetch(`${url}/api/health`, {signal: abort.signal});
        if (!res.ok) throw own(`The server answered ${res.status}. Is this Playarr's address?`);
        health = await res.json().catch(() => {
            throw own("That address answered, but it isn't Playarr.");
        });
    } catch (err) {
        if (err instanceof Error && err.name === "AbortError") {
            throw new Error(`No answer from that address. Check it, and that ${noun} is on the same network.`);
        }
        // Our own messages pass through; anything else is the network failing. Expo's fetch throws a plain
        // Error ("fetch failed: java.net.UnknownHostException …") rather than a TypeError, so match by origin
        if (err instanceof Error && ours.has(err)) throw err;
        throw new Error(`Can't reach that address. Check it, and that ${noun} is on the same network.`);
    } finally {
        clearTimeout(timer);
    }
    if (health.status !== "ok") throw new Error("That address answered, but it isn't Playarr.");
    if (health.product !== "playarr") throw new Error("That address answered, but it isn't Playarr.");
    // Each side says which one to update
    if ((health.apiLevel ?? 0) < APP_API_LEVEL) {
        throw new Error("This Playarr is too old for the app. Update Playarr on your server, then try again.");
    }
    if ((health.minAppApiLevel ?? 0) > APP_API_LEVEL) {
        throw new Error("This app is too old for your Playarr. Update the app, then try again.");
    }
    return {url, name: health.name, version: health.version};
}

/** Whether an address is plain HTTP outside the home network, where the sign-in could be read. */
export function isInsecureRemote(url: string): boolean {
    try {
        const u = new URL(url);
        if (u.protocol === "https:") return false;
        const h = u.hostname;
        return !(
            h === "localhost" || h.endsWith(".local") || h.endsWith(".lan") ||
            /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
            /^127\./.test(h) || /^169\.254\./.test(h) || /^\[?(fe80|fd|fc)/i.test(h)
        );
    } catch {
        return false;
    }
}
