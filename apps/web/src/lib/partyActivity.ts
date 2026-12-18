import {useSyncExternalStore} from "react";

/** How long a watch party notification stays on screen. */
export const PARTY_ACTIVITY_DURATION_MS = 5_000;
/** Repeated seeks by the same user within this window collapse into one notification. */
const SEEK_COALESCE_MS = 1_500;
const MAX_VISIBLE = 4;

export type PartyActivityKind =
    | "play"
    | "pause"
    | "seek"
    | "media"
    | "join"
    | "leave"
    | "disconnect"
    | "start"
    /** Everyone has loaded a party's first title, which waits for play. */
    | "ready"
    | "resume_after_buffering";

export interface PartyActivity {
    id: number;
    kind: PartyActivityKind;
    userId?: number;
    username?: string;
    thumb?: string;
    positionMs?: number;
    title?: string;
    /** When the notification was (re)shown; drives the auto-dismiss timer and progress bar. */
    shownAt: number;
}

type NewActivity = Omit<PartyActivity, "id" | "shownAt">;

let items: PartyActivity[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function emit(next: PartyActivity[]) {
    items = next;
    listeners.forEach(l => l());
}

export function pushPartyActivity(activity: NewActivity) {
    const now = Date.now();
    const last = items[items.length - 1];
    if (
        activity.kind === "seek"
        && last?.kind === "seek"
        && last.userId === activity.userId
        && now - last.shownAt < SEEK_COALESCE_MS
    ) {
        // Update the existing seek notification in place and restart its timer.
        emit([...items.slice(0, -1), {...last, ...activity, shownAt: now}]);
        return;
    }
    emit([...items, {...activity, id: nextId++, shownAt: now}].slice(-MAX_VISIBLE));
}

export function dismissPartyActivity(id: number) {
    emit(items.filter(a => a.id !== id));
}

export function clearPartyActivity() {
    emit([]);
}

function subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function usePartyActivity(): PartyActivity[] {
    return useSyncExternalStore(subscribe, () => items);
}
