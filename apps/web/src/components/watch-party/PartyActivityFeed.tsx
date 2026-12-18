import {useEffect} from "react";
import {Avatar, Button} from "@heroui/react";
import {Icon} from "@iconify-icon/react";
import {AnimatePresence, motion} from "framer-motion";
import {
    dismissPartyActivity,
    PARTY_ACTIVITY_DURATION_MS,
    type PartyActivity,
    usePartyActivity,
} from "../../lib/partyActivity.ts";
import {formatTimestamp} from "../../lib/utils.ts";

const ICONS: Record<PartyActivity["kind"], string> = {
    play: "mdi:play",
    pause: "mdi:pause",
    seek: "mdi:fast-forward",
    media: "mdi:television-play",
    join: "mdi:account-plus",
    leave: "mdi:account-minus",
    disconnect: "mdi:lan-disconnect",
    start: "mdi:play-circle",
    ready: "mdi:account-check",
    resume_after_buffering: "mdi:play-circle",
};

function describe(a: PartyActivity): string {
    const name = a.username || "Someone";
    const at = a.positionMs != null ? formatTimestamp(a.positionMs) : null;
    switch (a.kind) {
        case "play":
            return at ? `${name} resumed at ${at}` : `${name} resumed`;
        case "pause":
            return at ? `${name} paused at ${at}` : `${name} paused`;
        case "seek":
            return `${name} seeked to ${at ?? "0:00"}`;
        case "media":
            return `${name} started ${a.title || "a new video"}`;
        case "join":
            return `${name} joined the watch party`;
        case "leave":
            return `${name} left the watch party`;
        case "disconnect":
            return `${name} disconnected, playback paused`;
        case "start":
            return "Everyone's ready, starting playback";
        case "ready":
            return "Everyone's ready. Press play to start";
        case "resume_after_buffering":
            return "Everyone caught up, resuming";
    }
}

function ActivityItem({activity}: { activity: PartyActivity }) {
    // Restart the timer whenever the notification is re-shown (coalesced seeks).
    useEffect(() => {
        const remaining = PARTY_ACTIVITY_DURATION_MS - (Date.now() - activity.shownAt);
        const timer = window.setTimeout(() => dismissPartyActivity(activity.id), Math.max(0, remaining));
        return () => clearTimeout(timer);
    }, [activity.id, activity.shownAt]);

    const isSystem = activity.username == null;

    return (
        <motion.div
            layout
            initial={{opacity: 0, x: 40}}
            animate={{opacity: 1, x: 0}}
            exit={{opacity: 0, x: 40, transition: {duration: 0.15}}}
            className="pointer-events-auto relative w-80 overflow-hidden rounded-xl border border-white/10 bg-content1/90 shadow-lg backdrop-blur-md"
            role="status"
        >
            <div className="flex items-center gap-3 py-2.5 pl-3 pr-1">
                {isSystem ? (
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/20 text-primary">
                        <Icon icon={ICONS[activity.kind]} width="18"/>
                    </div>
                ) : (
                    <div className="relative shrink-0">
                        <Avatar src={activity.thumb || undefined} name={activity.username} size="sm"/>
                        <span className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-white">
                            <Icon icon={ICONS[activity.kind]} width="11"/>
                        </span>
                    </div>
                )}
                <p className="flex-1 text-sm leading-snug text-foreground">{describe(activity)}</p>
                <Button
                    isIconOnly
                    size="sm"
                    variant="light"
                    aria-label="Dismiss notification"
                    onPress={() => dismissPartyActivity(activity.id)}
                >
                    <Icon icon="mdi:close" width="16"/>
                </Button>
            </div>
            <div className="absolute inset-x-0 bottom-0 h-0.5 bg-white/10">
                <div
                    key={activity.shownAt}
                    className="party-activity-progress h-full bg-primary"
                    style={{animationDuration: `${PARTY_ACTIVITY_DURATION_MS}ms`}}
                />
            </div>
        </motion.div>
    );
}

/** Top-right stack of watch party events (play, pause, seek, joins...). */
export default function PartyActivityFeed() {
    const activity = usePartyActivity();
    return (
        <div className="pointer-events-none fixed right-4 top-16 z-[110] flex flex-col items-end gap-2">
            <AnimatePresence initial={false}>
                {activity.map(a => <ActivityItem key={a.id} activity={a}/>)}
            </AnimatePresence>
        </div>
    );
}
