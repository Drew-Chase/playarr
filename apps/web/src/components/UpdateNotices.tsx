import {useEffect} from "react";
import {useLocation, useNavigate} from "react-router-dom";
import {toast} from "sonner";
import {usePlayarrUpdate, usePlexUpdate} from "../hooks/useUpdates.ts";

const KEY = "playarr-updates-seen";

/** Says once per version, in this browser, that Playarr or Plex has an update. Not while watching something. */
export default function UpdateNotices() {
    const playarr = usePlayarrUpdate().data?.releases[0]?.version;
    const plex = usePlexUpdate().data?.release?.version;
    const navigate = useNavigate();
    const quiet = /^\/(player|server\/updates)/.test(useLocation().pathname);

    useEffect(() => {
        if (quiet) return;
        let seen: Record<string, string> = {};
        try {
            seen = JSON.parse(localStorage.getItem(KEY) ?? "{}");
        } catch { /* told again */ }
        for (const [name, version] of [["Playarr", playarr], ["Plex Media Server", plex]]) {
            if (!name || !version || seen[name] === version) continue;
            seen[name] = version;
            toast.info(`${name} ${version.split("-")[0]} is available`, {
                action: {label: "What's new", onClick: () => navigate("/server/updates")}, duration: 20_000,
            });
        }
        localStorage.setItem(KEY, JSON.stringify(seen));
    }, [playarr, plex, quiet, navigate]);
    return null;
}
