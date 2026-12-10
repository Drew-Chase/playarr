import {useNavigate} from "react-router-dom";
import {Icon} from "@iconify-icon/react";
import type {CalendarEvent, CalendarEventStatus} from "../../lib/types.ts";

interface StatusStyle
{
    label: string;
    bg: string;
    hover: string;
    bar: string;
    text: string;
    dot: string;
}

const STATUS_STYLES: Record<CalendarEventStatus, StatusStyle> = {
    downloaded: {label: "Downloaded", bg: "bg-emerald-500/15", hover: "hover:bg-emerald-500/25", bar: "bg-emerald-400", text: "text-emerald-300", dot: "bg-emerald-400"},
    downloaded_unmonitored: {label: "Downloaded", bg: "bg-emerald-900/30", hover: "hover:bg-emerald-900/50", bar: "bg-emerald-700", text: "text-emerald-400/80", dot: "bg-emerald-700"},
    missing_monitored: {label: "Missing", bg: "bg-rose-500/15", hover: "hover:bg-rose-500/25", bar: "bg-rose-400", text: "text-rose-300", dot: "bg-rose-400"},
    missing_unmonitored: {label: "Unmonitored", bg: "bg-amber-500/15", hover: "hover:bg-amber-500/25", bar: "bg-amber-400", text: "text-amber-300", dot: "bg-amber-400"},
    unaired: {label: "Upcoming", bg: "bg-sky-500/15", hover: "hover:bg-sky-500/25", bar: "bg-sky-400", text: "text-sky-300", dot: "bg-sky-400"},
    unreleased: {label: "Unreleased", bg: "bg-white/[0.06]", hover: "hover:bg-white/10", bar: "bg-default-500", text: "text-default-600", dot: "bg-default-500"},
};

/** Legend entries, each toggling one or more statuses on/off. */
export const STATUS_LEGEND: { label: string; statuses: CalendarEventStatus[]; dot: string }[] = [
    {label: "Downloaded", statuses: ["downloaded", "downloaded_unmonitored"], dot: STATUS_STYLES.downloaded.dot},
    {label: "Upcoming", statuses: ["unaired"], dot: STATUS_STYLES.unaired.dot},
    {label: "Missing", statuses: ["missing_monitored"], dot: STATUS_STYLES.missing_monitored.dot},
    {label: "Missing (unmonitored)", statuses: ["missing_unmonitored"], dot: STATUS_STYLES.missing_unmonitored.dot},
    {label: "Unreleased", statuses: ["unreleased"], dot: STATUS_STYLES.unreleased.dot},
];

function getEventRoute(event: CalendarEvent): string | null
{
    if (event.type === "movie" && event.radarrMovie?.tmdbId)
    {
        return `/detail/tmdb/movie/${event.radarrMovie.tmdbId}`;
    }
    if (event.type === "tv" && event.sonarrEpisode?.series?.tmdbId)
    {
        return `/detail/tmdb/tv/${event.sonarrEpisode.series.tmdbId}`;
    }
    return null;
}

interface CalendarEventBarProps
{
    event: CalendarEvent;
    /** compact: one-line pill (month). card: poster + details (week/upcoming). expanded: full row (day). */
    variant?: "compact" | "card" | "expanded";
}

export default function CalendarEventBar({event, variant = "compact"}: CalendarEventBarProps)
{
    const navigate = useNavigate();
    const s = STATUS_STYLES[event.status];
    const route = getEventRoute(event);
    const epCode = event.type === "tv" ? event.subtitle?.split(" - ")[0] : undefined;
    const epTitle = event.type === "tv" ? event.subtitle?.split(" - ").slice(1).join(" - ") : undefined;

    const interactive = route ? `cursor-pointer ${s.hover}` : "cursor-default";
    const handleClick = () =>
    {
        if (route) navigate(route);
    };

    if (variant === "expanded")
    {
        return (
            <div
                className={`${s.bg} ${interactive} relative rounded-2xl p-3 flex gap-4 ring-1 ring-white/5 transition-colors overflow-hidden`}
                onClick={handleClick}
                data-href={route ?? undefined}
            >
                <span className={`absolute left-0 top-3 bottom-3 w-1 rounded-r-full ${s.bar}`}/>
                {event.posterUrl ? (
                    <img src={event.posterUrl} alt="" className="w-16 h-24 object-cover rounded-xl shrink-0 ml-1.5" loading="lazy"/>
                ) : (
                    <div className="w-16 h-24 rounded-xl bg-content3 shrink-0 ml-1.5 flex items-center justify-center">
                        <Icon icon={event.type === "tv" ? "mdi:television" : "mdi:movie"} width="24" className="text-default-400"/>
                    </div>
                )}
                <div className="flex-1 min-w-0 py-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                        <span className={`text-[11px] font-bold uppercase tracking-wide ${s.text}`}>{s.label}</span>
                        {event.isSeriesPremiere && <span className="text-[11px] font-bold uppercase tracking-wide text-primary">Series premiere</span>}
                        {!event.isSeriesPremiere && event.isSeasonPremiere && <span className="text-[11px] font-bold uppercase tracking-wide text-primary">Season premiere</span>}
                    </div>
                    <p className="font-bold text-base mt-1 truncate">{event.title}</p>
                    {event.subtitle && <p className="text-sm text-default-600 mt-0.5 truncate">{event.subtitle}</p>}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-xs text-default-500">
                        <span className="inline-flex items-center gap-1">
                            <Icon icon={event.type === "tv" ? "mdi:television" : "mdi:movie-open"} width="14"/>
                            {event.type === "tv" ? "Episode" : "Movie"}
                        </span>
                        {event.time && <span className="inline-flex items-center gap-1"><Icon icon="mdi:clock-outline" width="14"/>{event.time}</span>}
                        {event.radarrMovie?.certification && <span>{event.radarrMovie.certification}</span>}
                        {event.radarrMovie?.genres && event.radarrMovie.genres.length > 0 && <span>{event.radarrMovie.genres.slice(0, 3).join(" · ")}</span>}
                    </div>
                </div>
                {route && <Icon icon="mdi:chevron-right" width="20" className="text-default-400 self-center"/>}
            </div>
        );
    }

    if (variant === "card")
    {
        return (
            <div
                className={`${s.bg} ${interactive} group relative rounded-xl p-2 flex gap-2.5 ring-1 ring-white/5 transition-colors`}
                title={`${event.title}${event.subtitle ? ` - ${event.subtitle}` : ""}`}
                onClick={handleClick}
                data-href={route ?? undefined}
            >
                {event.posterUrl ? (
                    <img src={event.posterUrl} alt="" className="w-10 h-[60px] object-cover rounded-lg shrink-0" loading="lazy"/>
                ) : (
                    <div className="w-10 h-[60px] rounded-lg bg-content3 shrink-0 flex items-center justify-center">
                        <Icon icon={event.type === "tv" ? "mdi:television" : "mdi:movie"} width="18" className="text-default-400"/>
                    </div>
                )}
                <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-bold leading-tight line-clamp-2">{event.title}</p>
                    {epCode && (
                        <p className="text-xs text-default-600 mt-0.5 truncate">
                            <span className={`font-semibold ${s.text}`}>{epCode}</span>
                            {epTitle ? ` · ${epTitle}` : ""}
                        </p>
                    )}
                    <p className="text-[11px] text-default-500 mt-0.5 flex items-center gap-1">
                        <span className={`w-1.5 h-1.5 rounded-full ${s.dot}`}/>
                        {event.time ?? (event.type === "movie" ? "Movie" : s.label)}
                    </p>
                </div>
            </div>
        );
    }

    // Compact pill — month cells
    const label = event.type === "tv" && epCode ? `${event.title} ${epCode}` : event.title;
    return (
        <div
            className={`${s.bg} ${interactive} flex items-center gap-1.5 rounded-md px-1.5 py-1 min-w-0 transition-colors shrink-0`}
            title={`${event.title}${event.subtitle ? ` - ${event.subtitle}` : ""}`}
            onClick={handleClick}
            data-href={route ?? undefined}
        >
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${s.dot}`}/>
            <span className={`text-xs leading-tight ${s.text} font-semibold truncate`}>{label}</span>
        </div>
    );
}
