import {forwardRef} from "react";
import {Link} from "react-router-dom";
import {motion} from "framer-motion";
import {Spinner, Tooltip} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import PosterImage from "../media/PosterImage.tsx";
import {tmdbImage} from "../../lib/utils.ts";
import {creditTitle, creditYear, type MergedCredit} from "../../lib/person.ts";

export type CreditStatus = "library" | "requested" | "none";

interface CreditCardProps {
    credit: MergedCredit;
    status: CreditStatus;
    /** Plex rating key, when the title is in the library. */
    plexKey?: string;
    /** Stagger position for the entrance animation. */
    index?: number;
    isRequesting?: boolean;
    onRequest?: (credit: MergedCredit) => void;
    /** Fixed width for use in scroll rows; grids size the card themselves. */
    width?: number;
}

/** A filmography poster: library status, role, and a quick add for titles Playarr doesn't have. */
const CreditCard = forwardRef<HTMLDivElement, CreditCardProps>(function CreditCard(
    {credit, status, plexKey, index = 0, isRequesting, onRequest, width},
    ref,
) {
    const title = creditTitle(credit);
    const year = creditYear(credit);
    const href = plexKey ? `/detail/${plexKey}` : `/detail/tmdb/${credit.media_type}/${credit.id}`;
    const dimmed = status === "none";

    const subtitle = [
        year || "TBA",
        credit.media_type === "tv" && credit.episode_count
            ? `${credit.episode_count} ep${credit.episode_count !== 1 ? "s" : ""}`
            : null,
    ].filter(Boolean).join(" · ");

    return (
        <motion.div
            ref={ref}
            layout
            initial={{opacity: 0, y: 12, scale: 0.97}}
            animate={{opacity: 1, y: 0, scale: 1}}
            exit={{opacity: 0, scale: 0.95, transition: {duration: 0.15}}}
            transition={{duration: 0.3, ease: [0.22, 1, 0.36, 1], delay: Math.min(index, 24) * 0.025}}
            className="group shrink-0"
            style={width ? {width} : undefined}
        >
            <Link to={href} className="block outline-none" aria-label={`${title}${year ? ` (${year})` : ""}`}>
                <div className="relative rounded-xl overflow-hidden bg-content2 aspect-[2/3] shadow-card ring-1 ring-white/5 transition-transform duration-300 ease-out group-hover:-translate-y-1">
                    <div className={`absolute inset-0 transition-[filter] duration-300 ${dimmed ? "saturate-[0.6] brightness-[0.8] group-hover:saturate-100 group-hover:brightness-100" : ""}`}>
                        <PosterImage
                            alt={title}
                            src={credit.poster_path ? tmdbImage(credit.poster_path, "w342") : ""}
                            className="object-cover w-full h-full transition-transform duration-500 ease-out group-hover:scale-105"
                        />
                    </div>

                    {/* Bottom fade so the status pill stays legible on bright posters */}
                    <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/60 to-transparent opacity-0 group-hover:opacity-100 transition-opacity"/>
                    <div className="absolute inset-0 rounded-xl ring-0 group-hover:ring-2 group-focus-visible:ring-2 ring-primary/70 transition-all"/>

                    {status === "library" && (
                        <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-primary text-primary-foreground px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide shadow-lg">
                            <Icon icon="mdi:check-bold" width="11"/>
                            In library
                        </span>
                    )}
                    {status === "requested" && (
                        <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/70 backdrop-blur-md text-white px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide">
                            <Icon icon="mdi:clock-outline" width="11"/>
                            Requested
                        </span>
                    )}

                    {credit.vote_average > 0 && (
                        <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/60 backdrop-blur-md px-2 py-0.5 text-[11px] text-white">
                            <Icon icon="mdi:star" width="11" className="text-yellow-500"/>
                            {credit.vote_average.toFixed(1)}
                        </span>
                    )}

                    {status === "none" && onRequest && (
                        <Tooltip content={`Add to ${credit.media_type === "movie" ? "Radarr" : "Sonarr"}`} placement="top" delay={300} closeDelay={0}>
                            <button
                                type="button"
                                aria-label={`Add ${title}`}
                                onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    if (!isRequesting) onRequest(credit);
                                }}
                                className={`absolute bottom-2 right-2 w-10 h-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow-glow transition-all duration-200 hover:scale-110 active:scale-95 focus-visible:opacity-100 focus-visible:translate-y-0 ${isRequesting ? "opacity-100 translate-y-0" : "opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0"}`}
                            >
                                {isRequesting ? <Spinner size="sm" color="current"/> : <Icon icon="mdi:plus" width="24"/>}
                            </button>
                        </Tooltip>
                    )}
                </div>
                <div className="mt-2 px-1">
                    <p className="text-sm font-semibold truncate group-hover:text-primary transition-colors">{title}</p>
                    {credit.roleLabel && (
                        <p className="text-xs text-default-500 truncate" title={credit.roleLabel}>{credit.roleLabel}</p>
                    )}
                    <p className="text-xs text-default-400">{subtitle}</p>
                </div>
            </Link>
        </motion.div>
    );
});

export default CreditCard;
