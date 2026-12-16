import {type ReactNode, useState} from "react";
import {Icon} from "@iconify-icon/react";
import {Link} from "react-router-dom";
import type {PlexMediaItem} from "../../lib/types.ts";
import {formatDuration} from "../../lib/utils.ts";
import {usePlexLogo} from "../../hooks/usePlexLogo.ts";
import {DetailTitle} from "./DetailLayout.tsx";
import StarRating from "./StarRating.tsx";
import ThemeMusicControl from "./ThemeMusicControl.tsx";
import {useAuth} from "../../providers/AuthProvider.tsx";

interface MetadataInfoProps {
    item: PlexMediaItem;
}

export default function MetadataInfo({item}: MetadataInfoProps) {
    const [expanded, setExpanded] = useState(false);
    // The shared guest account is many people, so it has no rating of its own.
    const {isGuest} = useAuth();
    // Only movies and shows swap their title for a logo; seasons and episodes keep their own titles
    const hasLogoTitle = item.type === "movie" || item.type === "show";
    const {logoUrl} = usePlexLogo(hasLogoTitle ? item : undefined);

    const title = getTitle(item);
    const metaParts = getMetaParts(item);

    return (
        <div>
            <DetailTitle title={title} logoUrl={logoUrl}/>

            <div className="flex flex-wrap items-center gap-2 mb-4 text-default-800">
                {metaParts.map((part, i) => (
                    <span key={i} className="flex items-center gap-2">
                        {i > 0 && <span className="text-default-500">|</span>}
                        {part}
                    </span>
                ))}
                {item.rating && (
                    <span className="flex items-center gap-1 ml-1">
                        <span className="text-default-300">|</span>
                        <Icon icon="mdi:star" width="14" className="text-yellow-500"/>
                        {item.rating.toFixed(1)}/10
                    </span>
                )}
                {!isGuest && (
                    <span className="flex items-center gap-2 ml-1">
                        <span className="text-default-300">|</span>
                        <StarRating item={item}/>
                    </span>
                )}
                <ThemeMusicControl item={item}/>
                {item.viewCount && item.viewCount > 0 && (
                    <span className="text-primary flex items-center gap-1 ml-1">
                        <span className="text-default-300">|</span>
                        <Icon icon="mdi:check-circle" width="14"/>
                        Watched
                    </span>
                )}
            </div>

            {item.summary && (
                <div className="max-w-2xl">
                    <p className={`text-sm text-default-700 leading-relaxed ${expanded ? "" : "line-clamp-3"}`}>
                        {item.summary}
                    </p>
                    {item.summary.length > 200 && (
                        <button
                            onClick={() => setExpanded(!expanded)}
                            className="text-xs text-primary hover:text-primary/80 mt-1 transition-colors"
                        >
                            {expanded ? "Show less" : "Read more"}
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}

function getTitle(item: PlexMediaItem): string {
    if (item.type === "season") {
        const count = item.leafCount;
        return count ? `${item.title} \u00B7 ${count} episode${count !== 1 ? "s" : ""}` : item.title;
    }
    return item.title;
}

function getMetaParts(item: PlexMediaItem): ReactNode[] {
    const parts: ReactNode[] = [];
    if (item.type === "episode") {
        if (item.grandparentTitle) {
            parts.push(
                <Link key="show" to={`/detail/${item.grandparentRatingKey}`} className="hover:text-primary transition-colors">
                    {item.grandparentTitle}
                </Link>
            );
        }
        const seasonEp = [
            item.parentIndex != null && (
                <Link key="season" to={`/detail/${item.parentRatingKey}`} className="hover:text-primary transition-colors">
                    Season {item.parentIndex}
                </Link>
            ),
            item.index != null && ` Episode ${item.index}`,
        ].filter(Boolean);
        if (seasonEp.length > 0) parts.push(<span key="sep">{seasonEp}</span>);
        if (item.duration) parts.push(formatDuration(item.duration));
    } else if (item.type === "season") {
        if (item.parentTitle) parts.push(item.parentTitle);
    } else {
        if (item.year) parts.push(String(item.year));
        if (item.contentRating) parts.push(item.contentRating);
        if (item.duration) parts.push(formatDuration(item.duration));
    }
    return parts;
}
