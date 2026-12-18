// Home's "Watch Together" row: the watch parties this user may join, open to
// everyone or limited to people who include them. Each is a wide card with
// what's playing (the frame where the party is, every few seconds, over the
// title's art), a live or paused badge, who's in it and its host; clicking
// joins and opens the player at the room's position. Hidden when there are none.
import {useState} from "react";
import {motion} from "framer-motion";
import {Avatar, AvatarGroup, Spinner} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {useNavigate} from "react-router-dom";
import {partyHostName, partyStatusLabel, useJoinableParties, useMetadata, usePartyFrame, type WatchRoom} from "@playarr/core";
import ContentRow from "../layout/ContentRow.tsx";
import {plexImage} from "../../lib/utils.ts";
import {useAuth} from "../../providers/AuthProvider.tsx";
import {useWatchPartyContext} from "../../providers/WatchPartyProvider.tsx";

const WIDTH = 400;
/** Frames that may fail (a busy Plex) before a card settles for the title's art. */
const MAX_FRAME_ERRORS = 3;

/**
 * The frame where the party is, over the title's art. A new frame loads
 * unseen and fades in over the last, so the card never flashes; going back
 * to a frame already loaded brings it to the top. A title without preview
 * thumbnails keeps its art: three frames failing before any loaded.
 */
function PartyFrame({src}: { src: string | undefined }) {
    const [loaded, setLoaded] = useState<string[]>([]);
    const [errors, setErrors] = useState(0);
    if (!src || (errors >= MAX_FRAME_ERRORS && !loaded.length)) return null;
    const shown = (loaded.includes(src) ? [...loaded.filter(u => u !== src), src] : loaded).slice(-2);
    return (
        <>
            {shown.map(url => (
                <motion.img key={url} src={url} alt="" initial={{opacity: 0}} animate={{opacity: 1}} transition={{duration: 0.6}}
                            className="absolute inset-0 h-full w-full object-cover"/>
            ))}
            {!loaded.includes(src) && (
                <img key={`next-${src}`} src={src} alt="" className="hidden"
                     onLoad={() => setLoaded(l => [...l.slice(-1), src])}
                     onError={() => setErrors(n => n + 1)}/>
            )}
        </>
    );
}

function PartyCard({room, fetchedAt, mine, busy, onJoin}: { room: WatchRoom; fetchedAt: number; mine: boolean; busy: boolean; onJoin: () => void }) {
    const {data: item} = useMetadata(room.media_id);
    const frame = usePartyFrame(room, fetchedAt);
    const live = room.status === "watching";
    const backdrop = item?.art || item?.thumb;
    const title = item?.grandparentTitle ?? item?.title ?? room.media_title ?? room.name ?? "Nothing playing yet";
    const episode = item?.type === "episode" ? `S${item.parentIndex} · E${item.index} · ${item.title}` : null;
    const people = room.participants.length;
    return (
        <button type="button" onClick={onJoin} disabled={busy} style={{width: WIDTH}}
                aria-label={`Join ${mine ? "your" : `${partyHostName(room)}'s`} watch party: ${title}`}
                className="group relative aspect-video shrink-0 overflow-hidden rounded-large bg-content2 text-left outline-none ring-primary focus-visible:ring-2">
            <div className="absolute inset-0 transition-transform duration-500 group-hover:scale-105">
                {backdrop ? (
                    <img src={plexImage(backdrop, WIDTH * 2, Math.round(WIDTH * 9 / 8))} alt="" loading="lazy"
                         className="absolute inset-0 h-full w-full object-cover"/>
                ) : (
                    <div className="absolute inset-0 flex items-center justify-center"><Icon icon="mdi:account-group" width="56" className="text-default-400"/></div>
                )}
                {/* A new title starts over: its frames, and whether it has any */}
                <PartyFrame key={`${room.media_id}:${room.media_version ?? ""}`} src={frame}/>
            </div>
            <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-transparent to-black/90"/>
            <div className="absolute inset-x-0 top-0 flex items-center justify-between p-3">
                <span className={`flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-bold uppercase tracking-wide ${live ? "bg-primary text-black" : "bg-black/60 text-white backdrop-blur"}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${live ? "bg-black animate-pulse" : "bg-default-400"}`}/>
                    {partyStatusLabel(room)}
                </span>
                {people > 0 && (
                    <AvatarGroup max={3} size="sm" isBordered={false} classNames={{count: "w-7 h-7 text-[10px] ring-2 ring-background"}}>
                        {room.participants.map(p => (
                            <Avatar key={p.user_id} src={p.thumb || undefined} name={p.username} className="w-7 h-7 ring-2 ring-background"/>
                        ))}
                    </AvatarGroup>
                )}
            </div>
            <div className="absolute inset-x-0 bottom-0 flex items-end gap-3 p-4">
                <div className="min-w-0 flex-1">
                    <p className="truncate text-lg font-bold text-white">{title}</p>
                    {episode && <p className="truncate text-sm text-white/80">{episode}</p>}
                    <p className="truncate text-xs text-white/70">
                        {mine ? "Your party" : `${partyHostName(room)}'s party`} · {people} watching
                    </p>
                </div>
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary text-black shadow-lg transition-transform group-hover:scale-110">
                    {busy ? <Spinner size="sm" color="current"/> : <Icon icon="mdi:play" width="24"/>}
                </span>
            </div>
        </button>
    );
}

export default function PartiesRow() {
    const watchParty = useWatchPartyContext();
    const {user} = useAuth();
    const navigate = useNavigate();
    const {data: rooms, dataUpdatedAt} = useJoinableParties(watchParty?.activeRoom?.id);
    const [joining, setJoining] = useState<string | null>(null);
    if (!watchParty || !rooms?.length) return null;

    const join = async (room: WatchRoom) => {
        setJoining(room.id);
        try {
            await watchParty.joinParty(room.id);
            if (room.media_id) navigate(`/player/${room.media_id}${room.media_version ? `?v=${room.media_version}` : ""}`);
        } catch {
            // the API wrapper shows the error
        } finally {
            setJoining(null);
        }
    };

    return (
        <ContentRow title="Watch Together" itemWidth={WIDTH}>
            {rooms.map(r => (
                <PartyCard key={r.id} room={r} fetchedAt={dataUpdatedAt} mine={r.host_user_id === user?.id} busy={joining === r.id} onJoin={() => void join(r)}/>
            ))}
        </ContentRow>
    );
}
