// Push notifications to the phone and TV apps, through Expo's push service
// (src-actix/push/). An app registers its Expo push token for its own device;
// each person picks the kinds they want.
import {api} from "./api.ts";

/** A kind of push. The keys are stable: the apps use them as Android notification channel ids. */
export type PushCategoryKey =
    | "new_episodes"
    | "new_releases"
    | "new_movies"
    | "requests"
    | "requests_pending"
    | "downloads"
    | "health"
    | "updates";

export interface PushCategoryMeta {
    key: PushCategoryKey;
    label: string;
    description: string;
    /** On unless the person turns it off. */
    default: boolean;
    /** Needed to get it at all; the server only lists what the person may get. */
    permission: "requests.manage" | "downloads.manage" | "dashboard.view" | "settings.manage" | null;
}

/**
 * Every category, in the server's order. Apps create an Android channel for each at startup, before
 * anyone is signed in; the settings screen uses `pushApi.preferences()`, which lists only the ones
 * the person can get.
 */
export const PUSH_CATEGORIES: readonly PushCategoryMeta[] = [
    {key: "new_episodes", label: "New episodes", description: "A new episode of a show you have been watching or have on your watchlist", default: true, permission: null},
    {key: "new_releases", label: "Watchlist arrivals", description: "A movie or show on your watchlist is ready to watch", default: true, permission: null},
    {key: "new_movies", label: "Every new movie", description: "Any movie added to the libraries", default: false, permission: null},
    {key: "requests", label: "Your requests", description: "Your request was approved, denied or is ready to watch", default: true, permission: null},
    {key: "requests_pending", label: "Requests to approve", description: "Someone asked for a title that waits for approval", default: true, permission: "requests.manage"},
    {key: "downloads", label: "Downloads", description: "A download finished or failed", default: true, permission: "downloads.manage"},
    {key: "health", label: "Server health", description: "A service can't be reached, or Playarr's machine runs short of space or memory", default: true, permission: "dashboard.view"},
    {key: "updates", label: "Updates", description: "A new version of Playarr or Plex Media Server", default: true, permission: "settings.manage"},
];

/** One category as the signed-in person has it. */
export interface PushCategory {
    key: PushCategoryKey;
    label: string;
    description: string;
    enabled: boolean;
    default: boolean;
}

export interface PushPreferences {
    categories: PushCategory[];
}

/**
 * What a push carries in `data`. `url` is a playarr:// link to open when it is tapped:
 * `playarr://item/<ratingKey>`, `playarr://library/<sectionKey>`, `playarr://requests`,
 * `playarr://status/<section>` (queue, downloader, updates), `playarr://server` or `playarr://home`.
 * A test push has no url and the category "test" (and no Android channel).
 */
export interface PushData {
    url?: string;
    category: PushCategoryKey | "test";
}

export const pushApi = {
    /** Register or replace this device's Expo push token. Needs a device token (Bearer pd_…). */
    register: (token: string, platform: "android" | "ios") =>
        api.put<{ success: boolean }>("/push/token", {token, platform}),
    /** Stop pushes to this device. */
    unregister: () => api.delete<{ success: boolean; removed: boolean }>("/push/token"),
    preferences: () => api.get<PushPreferences>("/push/preferences"),
    /** Only the categories given change. */
    savePreferences: (changes: Partial<Record<PushCategoryKey, boolean>>) =>
        api.put<PushPreferences>("/push/preferences", changes),
    /** A test push to every registered device of the signed-in person; says how many. */
    test: () => api.post<{ devices: number }>("/push/test"),
};
