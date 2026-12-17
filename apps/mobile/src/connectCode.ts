// Signing in from the web UI's "Connect an app" QR code: check the address
// in it is a Playarr server, trade the code for this phone's device token,
// and keep both.
import {useCallback, useState} from "react";
import {errorText, type Redeemed} from "@playarr/core";
import {checkServer} from "./servers";
import {devicePlatform, deviceName, useSession} from "./session";

/**
 * The code goes to the server in the QR code, not to the one this app uses
 * now (there may be none yet), so this is a plain request and not the
 * configured API client.
 */
async function redeemAt(url: string, code: string): Promise<Redeemed> {
    let res: Response;
    try {
        res = await fetch(`${url}/api/devices/connect/redeem`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify({code, name: deviceName(), platform: devicePlatform}),
        });
    } catch {
        throw new Error("Can't reach that server. Check that your phone is on the same network.");
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.token) {
        throw new Error(body.error ? errorText(body.error) : "That code didn't work. Show a new one in Playarr and scan it again.");
    }
    return body as Redeemed;
}

/** Connect and sign in with a server address and a connect code. */
export function useConnectCode() {
    const {connectWithToken} = useSession();
    const [busy, setBusy] = useState(false);
    const connect = useCallback(async (address: string, code: string) => {
        setBusy(true);
        try {
            const server = await checkServer(address);
            const {token} = await redeemAt(server.url, code);
            await connectWithToken(server, token);
        } finally {
            setBusy(false);
        }
    }, [connectWithToken]);
    return {connect, busy};
}
