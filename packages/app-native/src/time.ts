// Times as the Server area's lists show them ("3 min ago"), shared by the
// phone's and the TV's screens.

/** "3 min ago", "2 h ago", "Mar 4" for Unix seconds or an ISO date. */
export function ago(when: number | string | null | undefined): string {
    if (when == null) return "Never";
    const ms = typeof when === "number" ? when * 1000 : Date.parse(when);
    if (!Number.isFinite(ms)) return "Never";
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 0) return `in ${until(-s)}`;
    if (s < 60) return "Just now";
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    if (s < 7 * 86400) return `${Math.floor(s / 86400)} d ago`;
    return new Date(ms).toLocaleDateString(undefined, {month: "short", day: "numeric", year: "numeric"});
}

function until(s: number): string {
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
    if (s < 86400) return `${Math.round(s / 3600)} h`;
    return `${Math.round(s / 86400)} d`;
}
