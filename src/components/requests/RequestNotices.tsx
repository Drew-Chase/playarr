import {useEffect, useRef} from "react";
import {useLocation, useNavigate} from "react-router-dom";
import {toast} from "sonner";
import {useRequestSummary} from "../../hooks/useRequests.ts";
import {requestsApi} from "../../lib/requests.ts";

/** Tells people what became of their requests, except while they watch something. */
export default function RequestNotices() {
    const {data} = useRequestSummary();
    const navigate = useNavigate();
    const watching = useLocation().pathname.startsWith("/player");
    const shown = useRef(new Set<number | string>());

    useEffect(() => {
        if (watching || !data) return;
        const fresh = data.notices.filter(r => !shown.current.has(`${r.id}${r.status}`));
        if (!fresh.length) return;
        for (const r of fresh) {
            shown.current.add(`${r.id}${r.status}`);
            const action = {label: "View", onClick: () => navigate(`/detail/tmdb/${r.mediaType}/${r.tmdbId}`)};
            if (r.status === "available") toast.success(`${r.title} is ready to watch`, {action, duration: 15_000});
            else if (r.status === "approved") toast.success(`Your request for ${r.title} was approved`, {action, duration: 10_000});
            else if (r.status === "denied") toast.info(`Your request for ${r.title} was denied`, {description: r.reason ?? undefined, duration: 15_000});
        }
        requestsApi.seen(fresh.map(r => r.id)).catch(() => {});
    }, [data, watching, navigate]);

    return null;
}
