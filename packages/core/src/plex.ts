import {api, apiFetch, apiUrl, authHeaders, coreConfig} from "./api.ts";
import type {CinemaItem, OnlineExtra} from "./types.ts";
import type {BandwidthRange, BandwidthSummary, ResourcePoint, WatchPartyRoomSummary, PlexDeletionPreview, PlexNowPlaying, WatchHistoryFilters, WatchHistoryPage, WatchStats} from "./types.ts";
import type {
    HomeProfile,
    PlexPin,
    PinPollResult,
    PlexUser,
    PlexLibrary,
    PlexMediaItem,
    IntroDbData,
    LibraryItems,
    StreamInfo,
    SearchHub,
    TimelineUpdate,
    SetupData,
    TmdbVideo,
    RecommendationGroup,
    GenreGroup,
    PlexCollection,
    PlexPlaylist,
    PlexArtwork,
    ArtworkKind,
    PlexMatchResult,
    PlexItemSetting,
    MetadataEdit,
} from "./types.ts";

// Each browser tab (or app) has its own Plex playback session, so viewers
// don't conflict. The host app picks the id (`configureCore({sessionId})`).
const sessionHeaders = () => ({ "X-Playarr-Session": coreConfig().sessionId });

// Status
function historyParams(values: Record<string, string | number | undefined>): string {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(values)) if (v !== undefined && v !== "") params.set(k, String(v));
    return params.toString();
}

/** Something the Plex server is doing in the background, with progress. */
export interface PlexActivity {
    uuid: string;
    type: string;
    title: string;
    subtitle: string;
    /** 0 to 100; -1 when Plex doesn't know. */
    progress: number;
    cancellable: boolean;
    library_key: string | null;
}

/** Plex's scheduled maintenance tasks (`GET /api/plex/maintenance/butler`). */
export interface PlexButler {
    tasks: { name: string; title: string; description: string; enabled: boolean; interval: number; randomized: boolean }[];
    /** Hours (0 to 23, server time) of the window Plex runs them in. */
    start_hour: number | null;
    end_hour: number | null;
}

export interface SubtitleOptions {
    /** Two-letter code. */
    language: string;
    sdh: boolean;
    /** Only for the parts spoken in another language. */
    forced: boolean;
}

/** A subtitle file found online. */
export interface FoundSubtitle {
    key: string;
    title: string;
    provider?: string | null;
    format?: string | null;
    downloads?: number | null;
    sdh: boolean;
    forced: boolean;
    perfectMatch: boolean;
}

/** The track Plex made of it; null while Plex is still at it. */
export interface AddedSubtitle {
    partId: number | null;
    streamId: number | null;
}

export type CleanupKind = "unmatched" | "duplicates";

export const plexApi = {
    getStatus: () => api.get<{ setup_complete: boolean; version: string; debug: boolean }>("/status"),

    completeSetup: (data: SetupData) => api.post("/setup", data),

    // Auth
    requestPin: () => api.post<PlexPin>("/auth/pin"),

    pollPin: (id: number) => api.get<PinPollResult>(`/auth/pin/${id}`),

    getUser: () => api.get<PlexUser>("/auth/user"),

    logout: () => api.post("/auth/logout"),

    checkGuestAvailable: () => api.get<{ available: boolean }>("/auth/guest"),

    guestLogin: () => api.post<{ success: boolean }>("/auth/guest-login"),

    getProfiles: () => api.get<HomeProfile[]>("/auth/profiles"),

    switchProfile: (id: number, pin?: string) => api.post<{ success: boolean }>(`/auth/profiles/${id}/switch`, {pin}),

    // Libraries
    getLibraries: () => api.get<PlexLibrary[]>("/libraries"),

    getLibraryItems: (key: string, start = 0, size = 50, sort?: string) =>
        api.get<LibraryItems>(`/libraries/${key}/items`, {
            start: start.toString(),
            size: size.toString(),
            ...(sort ? { sort } : {}),
        }),

    getLibraryRecent: (key: string) =>
        api.get<PlexMediaItem[]>(`/libraries/${key}/recent`),

    // Media
    getMetadata: (id: string) => api.get<PlexMediaItem>(`/media/${id}`),

    getIntroDb: (id: string) => api.get<IntroDbData>(`/introdb/${id}`),

    getChildren: (id: string) => api.get<PlexMediaItem[]>(`/media/${id}/children`),
    /** A collection's items; works for smart collections, which have no children. */
    getCollectionItems: (id: string) => api.get<PlexMediaItem[]>(`/collections/${id}/items`),

    getAllEpisodes: (showId: string) => api.get<PlexMediaItem[]>(`/media/${showId}/allLeaves`),

    getShowOnDeck: (id: string) => api.get<PlexMediaItem | null>(`/media/${id}/onDeck`),

    getRelated: (id: string) => api.get<PlexMediaItem[]>(`/media/${id}/related`),

    getTmdbVideos: (tmdbId: number, mediaType: "movie" | "tv") =>
        api.get<{ results: TmdbVideo[] }>("/discover/videos", {
            tmdb_id: tmdbId.toString(),
            type: mediaType,
        }),

    /** Plex's online trailers and clips for a movie or show by its TMDB id, trailers first (empty when Plex has none). */
    getOnlineExtras: (tmdbId: number, mediaType: "movie" | "tv") =>
        api.get<OnlineExtra[]>(`/plex/online-extras/${tmdbId}`, {type: mediaType}),

    /** Where an online extra plays (an MP4 that answers range requests), by its `key`. */
    onlineExtraStreamUrl: (key: string) => apiUrl(`/plex/online-extras/stream/${key.split("/").map(encodeURIComponent).join("/")}`),

    /** Cinema trailers and pre-roll videos Plex picks to play before a movie. */
    getCinema: (id: string, count: number) => api.get<CinemaItem[]>(`/media/${id}/cinema`, {count: String(count)}),

    getStreamUrl: (id: string, quality?: string, directPlay = true, directStream = false, {version, subtitleSize, textSubtitles}: { version?: number | null; subtitleSize?: number; textSubtitles?: boolean } = {}) =>
        api.get<StreamInfo>(`/media/${id}/stream`, {
            ...(quality ? { quality } : {}),
            direct_play: directPlay.toString(),
            ...(directStream ? { direct_stream: "true" } : {}),
            ...(version ? { version: String(version) } : {}),
            ...(subtitleSize ? { subtitle_size: String(subtitleSize) } : {}),
            ...(textSubtitles ? { text_subtitles: "true" } : {}),
        }, sessionHeaders()),

    /** Ping a Plex transcode session to keep it alive during pause. */
    pingTranscode: (sessionId: string) =>
        api.get(`/media/transcode-ping/${sessionId}`, undefined, sessionHeaders()),

    /** The other editions of a movie, such as a Director's Cut. */
    getEditions: (id: string) => api.get<{ ratingKey: string; title: string; editionTitle: string | null }[]>(`/media/${id}/editions`),

    /** Search the subtitle services the Plex server uses. */
    searchSubtitles: (id: string, {language, sdh, forced}: SubtitleOptions) =>
        api.get<FoundSubtitle[]>(`/metadata/${id}/subtitles`, {language, sdh: String(sdh), forced: String(forced)}),

    downloadSubtitles: (id: string, key: string) => api.post<AddedSubtitle>(`/metadata/${id}/subtitles/download`, {key}),

    uploadSubtitles: (id: string, file: File, {language, sdh, forced}: SubtitleOptions) =>
        api.upload<AddedSubtitle>(`/metadata/${id}/subtitles/upload?${new URLSearchParams({name: file.name, language, sdh: String(sdh), forced: String(forced)})}`, file),

    getBifData: async (id: string, version?: number | null): Promise<ArrayBuffer | null> => {
        try {
            const response = await apiFetch(`/media/${id}/bif${version ? `?version=${version}` : ""}`);
            if (!response.ok) return null;
            return response.arrayBuffer();
        } catch {
            return null;
        }
    },

    // Hubs
    getContinueWatching: () => api.get<PlexMediaItem[]>("/hubs/continue-watching"),

    removeFromContinueWatching: (id: string) => api.delete<{ success: boolean }>(`/hubs/continue-watching/${id}`),

    getOnDeck: () => api.get<PlexMediaItem[]>("/hubs/on-deck"),

    getRecentlyAdded: () => api.get<PlexMediaItem[]>("/hubs/recently-added"),

    getRecentlyAired: () => api.get<PlexMediaItem[]>("/hubs/recently-aired"),

    getRecentlyReleasedMovies: () => api.get<PlexMediaItem[]>("/hubs/recently-released-movies"),

    getRecommendations: (count = 5, limit = 20) =>
        api.get<RecommendationGroup[]>(`/hubs/recommendations?count=${count}&limit=${limit}`),

    // Libraries (genre browsing)
    getLibraryGenres: (key: string) =>
        api.get<Array<{ key: string; title: string }>>(`/libraries/${key}/genres`),

    getLibraryByGenre: (key: string, genres: string[], size?: number) =>
        api.get<GenreGroup[]>(`/libraries/${key}/by-genre`, {
            genres: genres.join(","),
            ...(size ? { size: size.toString() } : {}),
        }),

    getLibraryCollections: (key: string) =>
        api.get<PlexCollection[]>(`/libraries/${key}/collections`),

    getPlaylists: () => api.get<PlexPlaylist[]>("/hubs/playlists"),
    getLibraryPlaylists: (section: string) =>
        api.get<PlexPlaylist[]>("/hubs/playlists", {section}),

    getPlaylistMetadata: (id: string) => api.get<PlexPlaylist>(`/hubs/playlists/${id}`),

    getPlaylistItems: (id: string) => api.get<PlexMediaItem[]>(`/hubs/playlists/${id}/items`),

    // Search
    search: (query: string, section?: string) =>
        api.get<SearchHub[]>("/search", section ? {q: query, section} : {q: query}),

    // Player
    updateTimeline: (update: TimelineUpdate) =>
        api.put("/player/timeline", update, sessionHeaders()),

    scrobble: (id: string) => api.put(`/player/scrobble/${id}`, undefined, sessionHeaders()),

    unscrobble: (id: string) => api.put(`/player/unscrobble/${id}`, undefined, sessionHeaders()),

    /** 0.5 to 5 stars, or null to clear the signed-in user's rating. */
    rate: (id: string, stars: number | null) => api.put(`/player/rate/${id}`, {stars}),

    // Send the stop signal in a way that survives the page or screen closing:
    // the host's beacon (sendBeacon on the web), or a keepalive fetch.
    sendStopBeacon: (ratingKey: string, key: string, timeMs: number, durationMs: number) => {
        const body = JSON.stringify({
            ratingKey, key, state: "stopped",
            time: timeMs, duration: durationMs,
            sessionId: coreConfig().sessionId,
        });
        const {beacon, credentials} = coreConfig();
        if (beacon) {
            beacon(apiUrl("/player/stop"), body);
            return;
        }
        void fetch(apiUrl("/player/stop"), {
            method: "POST", body, keepalive: true, credentials,
            headers: {"Content-Type": "application/json", ...authHeaders()},
        }).catch(() => undefined);
    },

    setPartStreams: (partId: number, opts: { subtitleStreamId?: number | null; audioStreamId?: number }) =>
        api.put<{ success: boolean }>(`/media/parts/${partId}/streams`, {
            subtitle_stream_id: opts.subtitleStreamId,
            audio_stream_id: opts.audioStreamId,
        }),


    // Playlist editing (runs as the signed-in user)
    createPlaylist: (title: string, ratingKeys: string[]) =>
        api.post<PlexPlaylist>("/playlists", {title, ratingKeys}),

    editPlaylist: (id: string, changes: { title?: string; summary?: string }) =>
        api.put<{ success: boolean }>(`/playlists/${id}`, changes),

    deletePlaylist: (id: string) => api.delete<{ success: boolean }>(`/playlists/${id}`),

    addToPlaylist: (id: string, ratingKeys: string[]) =>
        api.put<{ success: boolean }>(`/playlists/${id}/items`, {ratingKeys}),

    removeFromPlaylist: (id: string, playlistItemId: number) =>
        api.delete<{ success: boolean }>(`/playlists/${id}/items/${playlistItemId}`),

    /** Move an entry after another entry, or to the top when `after` is omitted. */
    movePlaylistItem: (id: string, playlistItemId: number, after?: number) =>
        api.put<{ success: boolean }>(`/playlists/${id}/items/${playlistItemId}/move`,
            {after: after != null ? String(after) : undefined}),

    // Collection editing (admin only)
    createCollection: (data: { sectionId: string; title: string; itemType: "movie" | "show"; ratingKeys: string[] }) =>
        api.post<PlexCollection>("/collections", data),

    deleteCollection: (id: string) => api.delete<{ success: boolean }>(`/collections/${id}`),

    addToCollection: (id: string, ratingKeys: string[]) =>
        api.put<{ success: boolean }>(`/collections/${id}/items`, {ratingKeys}),

    removeFromCollection: (id: string, ratingKey: string) =>
        api.delete<{ success: boolean }>(`/collections/${id}/items/${ratingKey}`),

    moveCollectionItem: (id: string, ratingKey: string, after?: string) =>
        api.put<{ success: boolean }>(`/collections/${id}/items/${ratingKey}/move`, {after}),

    // Metadata and artwork editing (admin only)
    editMetadata: (id: string, edit: MetadataEdit) =>
        api.put<PlexMediaItem>(`/metadata/${id}`, edit),

    listArtwork: (id: string, kind: ArtworkKind) =>
        api.get<PlexArtwork[]>(`/metadata/${id}/artwork/${kind}`),

    selectArtwork: (id: string, kind: ArtworkKind, key: string) =>
        api.put<{ success: boolean }>(`/metadata/${id}/artwork/${kind}`, {key}),

    artworkFromUrl: (id: string, kind: ArtworkKind, url: string) =>
        api.post<{ success: boolean }>(`/metadata/${id}/artwork/${kind}/url`, {url}),

    uploadArtwork: (id: string, kind: ArtworkKind, file: File) =>
        api.upload<{ success: boolean }>(`/metadata/${id}/artwork/${kind}/upload`, file),

    /** Streams playing on the server now (admin only). */
    nowPlaying: () => api.get<PlexNowPlaying[]>("/plex/sessions"),
    watchPartyRooms: () => api.get<WatchPartyRoomSummary[]>("/plex/sessions/rooms"),
    serverResources: () => api.get<ResourcePoint[]>("/plex/statistics/resources"),
    watchHistory: (filters: WatchHistoryFilters, start: number, size: number) =>
        api.get<WatchHistoryPage>(`/plex/history?${historyParams({...filters, start, size})}`),
    watchStats: (filters: WatchHistoryFilters) =>
        api.get<WatchStats>(`/plex/history/stats?${historyParams({...filters, tz: -new Date().getTimezoneOffset()})}`),
    plexAccounts: () => api.get<{ id: number; name: string }[]>("/plex/history/accounts"),
    bandwidth: (range: BandwidthRange) => api.get<BandwidthSummary>(`/plex/statistics/bandwidth?range=${range}`),
    terminateSession: (sessionId: string, reason: string) =>
        api.post<{ success: boolean }>(`/plex/sessions/${encodeURIComponent(sessionId)}/terminate`, {reason}),

    // Refresh, analyze and delete (admin only)
    refreshItem: (id: string, force = false) => api.put<{ success: boolean }>(`/metadata/${id}/refresh?force=${force}`),
    analyzeItem: (id: string) => api.put<{ success: boolean }>(`/metadata/${id}/analyze`),
    deletionPreview: (id: string) => api.get<PlexDeletionPreview>(`/metadata/${id}/deletion`),
    deleteItem: (id: string) => api.delete<{ success: boolean }>(`/metadata/${id}`),
    mergeItems: (id: string, ids: string[]) => api.put<{ success: boolean }>(`/metadata/${id}/merge`, {ids}),
    splitItem: (id: string) => api.put<{ success: boolean }>(`/metadata/${id}/split`),
    deleteVersion: (id: string, mediaId: number) => api.delete<{ success: boolean }>(`/metadata/${id}/media/${mediaId}`),
    cleanup: (key: string, kind: CleanupKind, start: number, size: number) =>
        api.get<{ total: number; items: PlexMediaItem[] }>(`/libraries/${key}/cleanup`, {kind, start: String(start), size: String(size)}),
    refreshLibrary: (key: string, force = false) => api.put<{ success: boolean }>(`/libraries/${key}/refresh?force=${force}`),
    analyzeLibrary: (key: string) => api.put<{ success: boolean }>(`/libraries/${key}/analyze`),
    emptyTrash: (key: string) => api.put<{ success: boolean }>(`/libraries/${key}/empty-trash`),
    cleanBundles: () => api.post<{ success: boolean }>("/plex/maintenance/clean-bundles"),
    optimizeDatabase: () => api.post<{ success: boolean }>("/plex/maintenance/optimize"),
    activities: () => api.get<PlexActivity[]>("/plex/maintenance/activities"),
    cancelActivity: (uuid: string) => api.delete<{ success: boolean }>(`/plex/maintenance/activities/${encodeURIComponent(uuid)}`),
    butler: () => api.get<PlexButler>("/plex/maintenance/butler"),
    runButlerTask: (name: string) => api.post<{ success: boolean }>(`/plex/maintenance/butler/${encodeURIComponent(name)}`),

    // Fix match and advanced settings (admin only)
    searchMatches: (id: string, search: { title?: string; year?: number }) =>
        api.get<PlexMatchResult[]>(`/metadata/${id}/matches`, {
            ...(search.title ? {title: search.title} : {}),
            ...(search.year ? {year: String(search.year)} : {}),
        }),

    applyMatch: (id: string, match: { guid: string; name: string; year?: number }) =>
        api.put<{ success: boolean }>(`/metadata/${id}/match`, match),

    unmatch: (id: string) => api.put<{ success: boolean }>(`/metadata/${id}/unmatch`),

    getItemSettings: (id: string) => api.get<PlexItemSetting[]>(`/metadata/${id}/prefs`),

    setItemSettings: (id: string, prefs: Record<string, string>) =>
        api.put<PlexItemSetting[]>(`/metadata/${id}/prefs`, {prefs}),
};
