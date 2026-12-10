import {useState} from "react";
import {motion} from "framer-motion";
import {useNavigate} from "react-router-dom";
import {Button, Dropdown, DropdownItem, DropdownMenu, DropdownSection, DropdownTrigger} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {toast} from "sonner";
import {api} from "../../lib/api.ts";
import {plexApi} from "../../lib/plex.ts";
import type {PlexMediaItem} from "../../lib/types.ts";
import ManualSearchModal from "../discover/ManualSearchModal.tsx";

interface SeasonCardProps {
    season: PlexMediaItem;
    index: number;
    sonarrSeriesId?: number;
    sonarrSeriesLink?: string;
    plexLink?: string;
}

/** A season tile in the show's season grid, with its own ⋮ menu. */
export default function SeasonCard({season, index, sonarrSeriesId, sonarrSeriesLink, plexLink}: SeasonCardProps) {
    const navigate = useNavigate();
    const [manualSearchOpen, setManualSearchOpen] = useState(false);

    const thumbUrl = season.thumb ? `/api/media/${season.ratingKey}/thumb` : "";
    const episodeCount = season.leafCount;
    const seasonNumber = season.index;

    const handleAutoSearch = async () => {
        if (!sonarrSeriesId || seasonNumber == null) return;
        try {
            await api.post("/sonarr/command", {
                name: "SeasonSearch",
                seriesId: sonarrSeriesId,
                seasonNumber,
            });
            toast.success(`Searching for ${season.title}`);
        } catch {
            toast.error("Failed to trigger search");
        }
    };

    const handleAction = (key: React.Key) => {
        switch (key) {
            case "auto-search":
                handleAutoSearch();
                break;
            case "manual-search":
                setManualSearchOpen(true);
                break;
            case "open-sonarr":
                if (sonarrSeriesLink) window.open(sonarrSeriesLink, "_blank");
                break;
            case "open-plex":
                if (plexLink) window.open(plexLink, "_blank");
                break;
            case "mark-watched":
                plexApi.scrobble(season.ratingKey).then(() => toast.success(`Marked ${season.title} as watched`)).catch(() => toast.error("Failed to update watch state"));
                break;
            case "mark-unwatched":
                plexApi.unscrobble(season.ratingKey).then(() => toast.success(`Marked ${season.title} as unwatched`)).catch(() => toast.error("Failed to update watch state"));
                break;
        }
    };

    const canSearchSonarr = !!sonarrSeriesId && seasonNumber != null;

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
                data-href={`/detail/${season.ratingKey}`}
            >
                <div className="relative rounded-xl overflow-hidden bg-content2 aspect-[2/3] shadow-card ring-1 ring-white/5">
                    {thumbUrl ? (
                        <img
                            src={thumbUrl}
                            alt={season.title}
                            className="object-cover w-full h-full group-hover:scale-105 transition-transform duration-200"
                            loading="lazy"
                        />
                    ) : (
                        <div className="w-full h-full bg-content3 flex items-center justify-center">
                            <Icon icon="mdi:folder" width="48" className="text-default-400"/>
                        </div>
                    )}
                    <div className="absolute inset-0 rounded-xl ring-0 group-hover:ring-2 ring-primary/70 transition-all"/>

                    {/* ⋮ menu (visible on hover) */}
                    <div className="absolute top-1 right-1 opacity-0 group-hover:opacity-100 transition-opacity z-10" onClick={(e) => e.stopPropagation()}>
                        <Dropdown>
                            <DropdownTrigger>
                                <Button isIconOnly size="sm" variant="flat" radius="full" className="bg-black/50 backdrop-blur-md min-w-7 w-7 h-7" aria-label="Season actions">
                                    <Icon icon="mdi:dots-vertical" width="14" className="text-white"/>
                                </Button>
                            </DropdownTrigger>
                            <DropdownMenu aria-label="Season actions" onAction={handleAction}>
                                {canSearchSonarr || sonarrSeriesLink ? (
                                    <DropdownSection title="Sonarr" showDivider>
                                        {canSearchSonarr ? (
                                            <DropdownItem key="auto-search" startContent={<Icon icon="mdi:magnify" width="16"/>}>
                                                Auto Search
                                            </DropdownItem>
                                        ) : null}
                                        {canSearchSonarr ? (
                                            <DropdownItem key="manual-search" startContent={<Icon icon="mdi:text-search" width="16"/>}>
                                                Manual Search
                                            </DropdownItem>
                                        ) : null}
                                        {sonarrSeriesLink ? (
                                            <DropdownItem key="open-sonarr" startContent={<Icon icon="mdi:open-in-new" width="16"/>}>
                                                Open in Sonarr
                                            </DropdownItem>
                                        ) : null}
                                    </DropdownSection>
                                ) : null}
                                <DropdownSection title="Plex">
                                    <DropdownItem key="mark-watched" startContent={<Icon icon="mdi:eye" width="16"/>}>
                                        Mark Watched
                                    </DropdownItem>
                                    <DropdownItem key="mark-unwatched" startContent={<Icon icon="mdi:eye-off" width="16"/>}>
                                        Mark Unwatched
                                    </DropdownItem>
                                    {plexLink ? (
                                        <DropdownItem key="open-plex" startContent={<Icon icon="mdi:open-in-new" width="16"/>}>
                                            Open in Plex
                                        </DropdownItem>
                                    ) : null}
                                </DropdownSection>
                            </DropdownMenu>
                        </Dropdown>
                    </div>
                </div>
                <div className="mt-2 px-1">
                    <p className="text-sm font-semibold truncate">{season.title}</p>
                    {episodeCount != null && (
                        <p className="text-xs text-default-400">{episodeCount} episode{episodeCount !== 1 ? "s" : ""}</p>
                    )}
                </div>
            </motion.div>
            {canSearchSonarr && (
                <ManualSearchModal
                    isOpen={manualSearchOpen}
                    onClose={() => setManualSearchOpen(false)}
                    title={`Search: ${season.parentTitle ?? ""} - ${season.title}`}
                    sonarrSeriesId={sonarrSeriesId}
                    sonarrSeasonNumber={seasonNumber}
                />
            )}
        </>
    );
}
