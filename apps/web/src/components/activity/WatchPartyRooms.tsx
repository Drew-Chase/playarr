import {Avatar, AvatarGroup, Chip, Progress} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {Link} from "react-router-dom";
import type {WatchPartyRoomSummary} from "../../lib/types.ts";
import {formatTimestamp} from "../../lib/utils.ts";

const STATUS: Record<string, string> = {
    idle: "Choosing something",
    loading: "Starting",
    watching: "Watching",
    paused: "Paused",
};

/** Playarr's watch party rooms, shown under the Plex sessions. */
export default function WatchPartyRooms({rooms}: { rooms: WatchPartyRoomSummary[] }) {
    return (
        <section aria-labelledby="watch-parties-heading">
            <h2 id="watch-parties-heading" className="flex items-center gap-2 text-sm font-semibold text-default-500 mb-3">
                <Icon icon="mdi:account-group" width="18"/>
                Watch parties
                <span className="text-default-400 font-normal">· {rooms.length}</span>
            </h2>
            <div className="grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-3">
                {rooms.map(r => {
                    const done = r.durationMs > 0 ? Math.min(100, (r.positionMs / r.durationMs) * 100) : 0;
                    return (
                        <div key={r.id} className="rounded-large bg-content1/60 ring-1 ring-white/5 p-3 flex flex-col gap-2 min-w-0">
                            <div className="flex items-start justify-between gap-2 min-w-0">
                                <div className="min-w-0">
                                    <p className="font-semibold truncate">{r.name || `${r.host}'s room`}</p>
                                    {r.mediaTitle ? (
                                        <Link to={`/detail/${r.mediaId}`} className="text-sm text-default-500 truncate block hover:underline">{r.mediaTitle}</Link>
                                    ) : (
                                        <p className="text-sm text-default-500">Nothing picked yet</p>
                                    )}
                                </div>
                                <Chip size="sm" variant="flat" color={r.status === "watching" ? "primary" : "default"}>
                                    {STATUS[r.status] ?? r.status}
                                </Chip>
                            </div>
                            <div className="flex items-center gap-2 min-w-0">
                                <AvatarGroup max={6} size="sm">
                                    {r.participants.map(p => (
                                        <Avatar key={p.userId} src={p.thumb || undefined} name={p.username} title={p.username}
                                                imgProps={{referrerPolicy: "no-referrer"}}/>
                                    ))}
                                </AvatarGroup>
                                <span className="text-xs text-default-500 truncate">
                                    {r.participants.length === 0 ? "Nobody connected" : `${r.participants.length} in the room · hosted by ${r.host}`}
                                </span>
                            </div>
                            {r.durationMs > 0 && (
                                <div className="flex items-center gap-2">
                                    <Progress aria-label={`${r.mediaTitle ?? "Room"} progress`} size="sm" value={done} className="flex-1"
                                              color={r.status === "watching" ? "primary" : "default"}/>
                                    <span className="text-xs text-default-500 tabular-nums shrink-0">
                                        {formatTimestamp(r.positionMs)} / {formatTimestamp(r.durationMs)}
                                    </span>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </section>
    );
}
