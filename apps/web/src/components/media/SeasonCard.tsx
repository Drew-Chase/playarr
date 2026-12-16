import {plexThumb} from "../../lib/utils.ts";
import PosterImage from "./PosterImage.tsx";
import {useCardMenu} from "../../hooks/useCardMenu.ts";
import {motion} from "framer-motion";
import {useNavigate} from "react-router-dom";
import {Button} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {usePlayActions} from "../../hooks/usePlayActions.ts";
import type {PlexMediaItem} from "../../lib/types.ts";
import ItemMenu from "./ItemMenu.tsx";

interface SeasonCardProps {
    season: PlexMediaItem;
    index: number;
}

/** A season tile in the show's season grid, with its own ⋮ menu. */
export default function SeasonCard({season, index}: SeasonCardProps) {
    const navigate = useNavigate();
    const thumbUrl = plexThumb(season.ratingKey, season.thumb);
    const episodeCount = season.leafCount;
    const playback = usePlayActions(season);
    const cardMenu = useCardMenu();

    return (
        <>
            <motion.div
                layout
                initial={{opacity: 0, scale: 0.95}}
                animate={{opacity: 1, scale: 1}}
                exit={{opacity: 0, scale: 0.95}}
                transition={{duration: 0.3, delay: index * 0.03}}
                className="cursor-pointer group"
                onClick={() => navigate(`/detail/${season.ratingKey}`)}
                onContextMenu={cardMenu.onContextMenu}
                data-href={`/detail/${season.ratingKey}`}
            >
                <div className="relative rounded-xl overflow-hidden bg-content2 aspect-[2/3] shadow-card ring-1 ring-white/5">
                    <PosterImage src={thumbUrl} alt={season.title} className="object-cover w-full h-full group-hover:scale-105 transition-transform duration-200"/>
                    <div className="absolute inset-0 rounded-xl ring-0 group-hover:ring-2 ring-primary/70 transition-all"/>

                    {/* ⋮ menu (visible on hover) */}
                    <div className={`absolute top-1 right-1 transition-opacity z-10 ${cardMenu.visibility}`} onClick={(e) => e.stopPropagation()}>
                        <ItemMenu item={season} isWatched={false} dropdownProps={cardMenu.dropdownProps} playback={playback}>
                            <Button isIconOnly size="sm" variant="flat" radius="full" className="bg-black/50 backdrop-blur-md min-w-7 w-7 h-7" aria-label="Season actions">
                                <Icon icon="mdi:dots-vertical" width="14" className="text-white"/>
                            </Button>
                        </ItemMenu>
                    </div>
                </div>
                <div className="mt-2 px-1">
                    <p className="text-sm font-semibold truncate">{season.title}</p>
                    {episodeCount != null && (
                        <p className="text-xs text-default-400">{episodeCount} episode{episodeCount !== 1 ? "s" : ""}</p>
                    )}
                </div>
            </motion.div>
        </>
    );
}
