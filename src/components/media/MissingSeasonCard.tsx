import {motion} from "framer-motion";
import {useNavigate} from "react-router-dom";
import {Icon} from "@iconify-icon/react";

interface MissingSeasonCardProps {
    seasonNumber: number;
    /** TMDB id of the show; the card opens its season page */
    showTmdbId?: string;
    index: number;
}

/** A season Sonarr knows about that Plex doesn't have yet. Opens the season page to download its episodes. */
export default function MissingSeasonCard({seasonNumber, showTmdbId, index}: MissingSeasonCardProps) {
    const navigate = useNavigate();
    const path = showTmdbId ? `/detail/tmdb/tv/${showTmdbId}/season/${seasonNumber}` : undefined;

    return (
        <motion.div
            layout
            initial={{opacity: 0, scale: 0.95}}
            animate={{opacity: 1, scale: 1}}
            exit={{opacity: 0, scale: 0.95}}
            transition={{duration: 0.3, delay: index * 0.03}}
            className="cursor-pointer group"
            onClick={() => path && navigate(path)}
            data-href={path}
        >
            <div className="relative rounded-xl overflow-hidden bg-content2 aspect-[2/3] shadow-card ring-1 ring-white/5 flex flex-col items-center justify-center gap-2 border border-dashed border-default-300">
                <Icon icon="mdi:folder-outline" width="48" className="text-default-400"/>
                <span className="text-xs font-semibold text-default-400">Not downloaded</span>
                <div className="absolute inset-0 rounded-xl ring-0 group-hover:ring-2 ring-primary/70 transition-all"/>
            </div>
            <div className="mt-2 px-1">
                <p className="text-sm font-semibold truncate">Season {seasonNumber}</p>
            </div>
        </motion.div>
    );
}
