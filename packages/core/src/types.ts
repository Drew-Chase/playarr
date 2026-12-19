// Settings types
export interface PlexConfig {
    url: string;
    token: string;
}

export interface SonarrConfig {
    url: string;
    api_key: string;
}

export interface RadarrConfig {
    url: string;
    api_key: string;
}

export interface TmdbConfig {
    api_key: string;
}

export interface DownloadClientConfig {
    name: string;
    type: "sabnzbd" | "nzbget" | "qbittorrent" | "transmission";
    url: string;
    api_key: string;
    username: string;
    password: string;
    enabled: boolean;
}

export interface RedactedSettings {
    plex: { url: string; has_token: boolean };
    sonarr: { url: string; has_api_key: boolean };
    radarr: { url: string; has_api_key: boolean };
    download_clients: {
        name: string;
        type: string;
        url: string;
        has_api_key: boolean;
        has_credentials: boolean;
        enabled: boolean;
    }[];
}

export interface ServiceUrls {
    plex_url: string;
    plex_machine_id: string | null;
    sonarr_url: string;
    radarr_url: string;
}

export interface ConnectionTestResult {
    success: boolean;
    message: string;
}

export interface SetupData {
    plex_url: string;
    sonarr?: SonarrConfig;
    radarr?: RadarrConfig;
    download_clients?: DownloadClientConfig[];
}

// Plex types
export interface PlexLibrary {
    key: string;
    title: string;
    type: string;
    thumb: string;
    art: string;
}

export interface PlexRole {
    id: number;
    filter: string;
    tag: string;
    role: string;
    thumb?: string;
}

export interface PlexTag {
    id?: number;
    filter?: string;
    tag: string;
}

export interface PlexReview {
    id: number;
    filter: string;
    tag: string;
    text: string;
    image: string;
    link: string;
    source: string;
}

export interface PlexMarker {
    id: number;
    type: "intro" | "credits" | "commercial";
    startTimeOffset: number;  // milliseconds
    endTimeOffset: number;    // milliseconds
}

export interface PlexChapter {
    id: number;
    index?: number;
    tag?: string;             // chapter title, e.g. "Previously On"
    thumb?: string;
    startTimeOffset: number;  // milliseconds
    endTimeOffset: number;    // milliseconds
}

/** Skip timestamps from TheIntroDB, in milliseconds. */
export interface IntroDbSegment {
    start_ms: number;
    end_ms: number;
}

export interface IntroDbData {
    intro: IntroDbSegment[];
    recap: IntroDbSegment[];
    credits: IntroDbSegment[];
}

/** A member of the Plex Home the session can switch to. */
export interface HomeProfile {
    id: number;
    title: string;
    thumb: string;
    /** Needs a PIN. */
    protected: boolean;
    restricted: boolean;
    owner: boolean;
    current: boolean;
}

/** A library as plex.tv knows it; `id` differs from the server's own `key`. */
export interface ShareLibrary {
    id: number;
    key: string;
    title: string;
    type: string;
}

export interface PlexShare {
    id: number;
    userId: number | null;
    username: string | null;
    email: string | null;
    allLibraries: boolean;
    libraryIds: number[];
    /** Missing when plex.tv didn't say. */
    restrictions?: ShareRestrictions;
    allowDownloads?: boolean;
}

/** What one kind of library shows someone; empty lists mean no limit. */
export interface ShareRestriction {
    allowedLabels: string[];
    excludedLabels: string[];
    allowedRatings: string[];
    excludedRatings: string[];
}

export interface ShareRestrictions {
    movies: ShareRestriction;
    television: ShareRestriction;
}

export interface ServerInvite {
    id: string;
    username: string | null;
    email: string | null;
    thumb: string | null;
    /** Seconds. */
    createdAt: number | null;
}

/** `/api/plex/shares`: who the Plex server is shared with. */
export interface SharesResponse {
    libraries: ShareLibrary[];
    shares: PlexShare[];
    invites: ServerInvite[];
}

export interface PlexExtra {
    ratingKey: string;
    key: string;
    title: string;
    subtype: string;
    type: string;
    duration: number;
    thumb?: string;
}

/**
 * One of Plex's online trailers or clips for a movie or show, found by its
 * TMDB id whether or not it is in the library (`/plex/online-extras`).
 */
export interface OnlineExtra {
    /** What the stream route takes: `{title id}/{clip id}/{file}`. */
    key: string;
    title: string;
    /** Plex's kind of extra: trailer, behindTheScenes, featurette… */
    subtype: string;
    /** In milliseconds. */
    duration?: number | null;
    /** An absolute address on Plex's public image host. */
    thumb?: string | null;
    /** The file's height: "1080", "720" or "sd". */
    resolution?: string | null;
}

export interface PlexMediaItem {
    ratingKey: string;
    key: string;
    title: string;
    titleSort?: string;
    type: "movie" | "show" | "season" | "episode";
    summary: string;
    year: number;
    thumb: string;
    art: string;
    duration: number;
    rating: number;
    audienceRating?: number;
    ratingImage?: string;
    audienceRatingImage?: string;
    contentRating: string;
    studio?: string;
    tagline?: string;
    addedAt: number;
    originallyAvailableAt?: string;
    viewOffset?: number;
    viewCount?: number;
    /** Theme song paths; seasons and episodes carry their show's. */
    theme?: string;
    parentTheme?: string;
    grandparentTheme?: string;
    /** The signed-in user's own rating, 0–10 (two per star). */
    userRating?: number;
    parentTitle?: string;
    grandparentTitle?: string;
    parentIndex?: number;
    index?: number;
    /** The agent match, e.g. "plex://movie/…"; "local://…" when unmatched. */
    guid?: string;
    Guid?: Array<{ id: string }>;
    Image?: Array<{ type: string; url: string; alt?: string }>;
    grandparentRatingKey?: string;
    grandparentThumb?: string;
    parentRatingKey?: string;
    leafCount?: number;
    childCount?: number;
    /** The files of the title; more than one when it has versions. */
    Media?: PlexMedia[];
    /** "Director's Cut"; Plex keeps each edition as an item of its own. */
    editionTitle?: string;
    Role?: PlexRole[];
    Director?: PlexTag[];
    Writer?: PlexTag[];
    Genre?: PlexTag[];
    Label?: PlexTag[];
    Collection?: PlexTag[];
    Producer?: PlexTag[];
    Country?: PlexTag[];
    originalTitle?: string;
    librarySectionID?: number;
    librarySectionTitle?: string;
    /** Playlists: Plex's mosaic of their first items. */
    composite?: string;
    /** A show's folders. */
    Location?: { path: string }[];
    /** Fields locked against metadata refreshes. */
    Field?: Array<{ name: string; locked: boolean }>;
    /** Position of this entry in a playlist (only on playlist items). */
    playlistItemID?: number;
    Review?: PlexReview[];
    Marker?: PlexMarker[];
    Chapter?: PlexChapter[];
    Extras?: { size?: number; Metadata?: PlexExtra[] };
}

export interface PlexMedia {
    id: number;
    /** A name given to the version, for example by Plex's optimizer. */
    title?: string;
    /** 42 for a version Plex's optimizer made. */
    proxyType?: number;
    /** "4k", "1080", "720", "sd"… */
    videoResolution?: string;
    duration: number;
    bitrate: number;
    width: number;
    height: number;
    videoCodec: string;
    audioCodec: string;
    container: string;
    aspectRatio?: number;
    audioChannels?: number;
    videoFrameRate?: string;
    videoProfile?: string;
    Part: PlexPart[];
}

export interface PlexPart {
    id: number;
    key: string;
    duration: number;
    file: string;
    size: number;
    container?: string;
    Stream?: PlexStream[];
}

export interface PlexStream {
    id: number;
    streamType: number; // 1=video, 2=audio, 3=subtitle
    codec: string;
    displayTitle: string;
    extendedDisplayTitle?: string;
    language: string;
    languageCode: string;
    title?: string;
    selected?: boolean;
    default?: boolean;
    forced?: boolean;
    /** Present for subtitles that sit in their own file. */
    key?: string;
    index?: number;
    bitrate?: number;
    profile?: string;
    // Video
    width?: number;
    height?: number;
    frameRate?: number;
    bitDepth?: number;
    chromaSubsampling?: string;
    scanType?: string;
    colorPrimaries?: string;
    colorTrc?: string;
    colorSpace?: string;
    colorRange?: string;
    DOVIPresent?: boolean;
    DOVIProfile?: number;
    // Audio
    channels?: number;
    audioChannelLayout?: string;
    samplingRate?: number;
}

export interface StreamInfo {
    url: string;
    type: "direct" | "hls" | "directstream";
    /** Plex transcode session ID (present for hls/directstream, absent for direct play). */
    session?: string;
    /** How the chosen subtitles arrive: as text to draw, or drawn into the video as text or as fixed pictures. */
    subtitles?: "text" | "burned" | "picture" | null;
    /** The master playlist, when it names text subtitles. */
    playlist?: string | null;
    /** Where the same master playlist can be loaded from, for players that need an address. */
    master?: string | null;
    media: PlexMedia;
    part: PlexPart;
}

export interface BifIndex {
    timestampMs: number;
    offset: number;
    size: number;
}

export interface BifData {
    version: number;
    imageCount: number;
    timestampMultiplier: number;
    images: BifIndex[];
    buffer: ArrayBuffer;
}

export interface LibraryItems {
    items: PlexMediaItem[];
    totalSize: number;
    offset: number;
    size: number;
}

export interface SearchHub {
    type: string;
    hubIdentifier: string;
    title: string;
    size: number;
    Metadata?: PlexMediaItem[];
    /** People and genres: tags of a library. */
    Directory?: SearchTag[];
}

/** A person or genre found by search, as a tag of one library. */
export interface SearchTag {
    id?: number;
    tag: string;
    thumb?: string;
    librarySectionID?: number;
    librarySectionTitle?: string;
    /** Plex's number for the library's kind: 1 movies, 2 TV. */
    librarySectionType?: number;
    /** How many titles in that library carry it. */
    count?: number;
}

// Auth types
export interface PlexPin {
    id: number;
    code: string;
}

export interface PinPollResult {
    claimed: boolean;
    auth_token?: string;
}

export interface PlexUser {
    id: number;
    uuid: string;
    username: string;
    title: string;
    email: string;
    thumb: string;
    /** The Plex server owner. */
    isAdmin?: boolean;
    /** The Plex Home guest account. */
    isGuest?: boolean;
    role?: { id: string; name: string };
    permissions?: Permission[];
}

/** What a user may do in Playarr (`src-actix/users/permissions.rs`). */
export type Permission =
    | "metadata.edit"
    | "subtitles.add"
    | "collections.manage"
    | "libraries.manage"
    | "libraries.edit"
    | "media.delete"
    | "arr.request"
    | "requests.auto"
    | "requests.manage"
    | "arr.manage"
    | "downloads.manage"
    | "indexers.search"
    | "activity.view"
    | "dashboard.view"
    | "streams.terminate"
    | "settings.manage"
    | "users.manage";

export interface PermissionInfo {
    key: Permission;
    label: string;
    description: string;
    group: string;
}

/** One person Playarr knows about (`GET /api/users`). */
export interface PlayarrUser {
    id: number;
    title: string;
    username?: string | null;
    email?: string | null;
    thumb?: string | null;
    kind: "owner" | "home" | "shared" | "guest";
    /** null: the default role. */
    assignedRoleId?: string | null;
    roleId: string;
    roleName: string;
    disabled: boolean;
    firstSeen?: number | null;
    lastSeen?: number | null;
    overrides: Partial<Record<Permission, boolean>>;
    permissions: Permission[];
}

export interface PlayarrRole {
    id: string;
    name: string;
    description: string;
    preset: boolean;
    permissions: Permission[];
    userCount: number;
}

export interface RolesResponse {
    roles: PlayarrRole[];
    permissions: PermissionInfo[];
    defaultRoleId: string;
}

export interface AuditEntry {
    id: number;
    at: number;
    userId?: number | null;
    userTitle: string;
    action: string;
    target: string;
    detail: string;
}

// Timeline
export interface TimelineUpdate {
    ratingKey: string;
    key: string;
    state: "playing" | "paused" | "stopped";
    time: number;
    duration: number;
}

// Download types
export interface DownloadItem {
    /** Client-native id (SABnzbd nzo_id, NZBGet NZBID, qBittorrent hash, Transmission id) */
    id: string;
    name: string;
    progress: number;
    speed: number;
    eta: string | null;
    status: string;
    size: number;
    downloaded: number;
    client_name: string;
    client_type: string;
}

export interface DownloadHistoryItem {
    name: string;
    status: string;
    size: number;
    completed_at: string | null;
    client_name: string;
    client_type: string;
}

export interface DownloadStatus {
    total_speed: number;
    queue_size: number;
    paused: boolean;
    queue: DownloadItem[];
    history: DownloadHistoryItem[];
}

// Watch Party types
export type WatchPartyAccessMode = "everyone" | "invite_only" | "by_user";
export type WatchPartyStatus = "idle" | "loading" | "watching" | "paused" | "buffering";

export interface WatchPartyParticipant {
    user_id: number;
    username: string;
    thumb: string;
    joined_at: string;
}

export interface WatchRoom {
    id: string;
    name: string | null;
    host_user_id: number;
    host_username: string;
    media_id: string;
    /** Id of the version everyone plays; absent or null means the first one. */
    media_version?: number | null;
    media_title: string | null;
    position_ms: number;
    duration_ms: number;
    status: WatchPartyStatus;
    access_mode: WatchPartyAccessMode;
    invite_code: string | null;
    allowed_user_ids: number[];
    participants: WatchPartyParticipant[];
    episode_queue: string[];
    created_at: string;
}

/** Someone a watch party can be limited to (`GET /plex/users`). */
export interface PlexServerUser {
    id: number;
    username: string;
    title: string;
    thumb: string;
}

export interface CreateWatchPartyRequest {
    name?: string;
    accessMode: WatchPartyAccessMode;
    allowedUserIds?: number[];
    /** Start the first title paused once everyone has loaded it, for the host to press play. */
    startPaused?: boolean;
}

export interface WsParticipantInfo {
    user_id: number;
    username: string;
    thumb: string;
    is_host: boolean;
}

/** Why a playback transition happened (used for party notifications). */
export type PlaybackCause = "user" | "disconnect" | "start" | "buffering_resolved";

/** Fields the server adds to play/pause/seek broadcasts. */
interface PlaybackBroadcast {
    position_ms: number;
    user_id?: number;
    username?: string;
    seq?: number;
    cause?: PlaybackCause;
}

/**
 * Watch party WebSocket messages. Mirrors `WsMessage` in
 * `src-actix/watch_party/websocket.rs`; keep both in sync.
 */
export type WsMessage =
    // Playback: client → server request, server → all clients result
    | ({ type: "play" } & PlaybackBroadcast)
    | ({ type: "pause" } & PlaybackBroadcast)
    | ({ type: "seek" } & PlaybackBroadcast)
    | {
        type: "media_change"; media_id: string; media_version?: number | null; title?: string | null; duration_ms?: number;
        /** Start offset (resume point) for the new media. */
        position_ms?: number; user_id?: number; username?: string; seq?: number
    }
    // State sync: server → client
    | {
        type: "heartbeat"; position_ms: number; is_paused: boolean; status: WatchPartyStatus;
        media_id: string; media_version?: number | null; seq: number; buffering_user_ids: number[]; timestamp: number
    }
    | {
        type: "room_state"; media_id: string; media_version?: number | null; media_title?: string | null; position_ms: number;
        is_paused: boolean; status: WatchPartyStatus; seq: number; buffering_user_ids: number[];
        participants: WsParticipantInfo[]; episode_queue: string[]
    }
    | { type: "buffering_state"; user_ids: number[]; seq: number }
    // Client → server
    | { type: "sync_request" }
    | { type: "sync_ack" }
    | { type: "buffering" }
    | { type: "buffering_end" }
    | { type: "ready"; media_id: string }
    | { type: "ping"; media_id?: string; buffering?: boolean; loaded?: boolean }
    | { type: "pong" }
    | { type: "next_episode" }
    | { type: "queue_add"; media_id: string }
    | { type: "queue_remove"; index: number }
    // Membership and misc
    | { type: "chat"; from: string; user_id: number; message: string }
    | { type: "join"; user_id: number; username: string; thumb: string }
    | { type: "leave"; user_id: number; username: string }
    | { type: "navigate"; media_id: string; route: string }
    | { type: "kicked"; reason?: string }
    | { type: "room_closed" }
    | { type: "error"; message: string };

export interface TmdbVideo {
    id: string;
    key: string;
    name: string;
    site: string;
    type: string;
    official: boolean;
    published_at: string;
}

// TMDB types
/** A title on the user's watchlist. */
export interface WatchlistEntry {
    id: number;
    mediaType: "movie" | "tv";
    tmdbId: number | null;
    ratingKey: string | null;
    title: string;
    year: number | null;
    /** TMDB poster path. */
    poster: string | null;
    addedAt: number;
    /** When Plex was last searched for it; null when Plex couldn't be asked. */
    checkedAt: number | null;
    /** The Plex item, when Plex has it. Only in the list, not in the answer to adding one. */
    plex?: PlexMediaItem | null;
}

export interface TmdbItem {
    id: number;
    title?: string;
    name?: string;
    overview: string;
    poster_path: string | null;
    backdrop_path: string | null;
    release_date?: string;
    first_air_date?: string;
    vote_average: number;
    media_type?: "movie" | "tv";
}

export interface DiscoverResults {
    movies: TmdbItem[];
    tv?: TmdbItem[];
}

export interface RecommendationGroup {
    title: string;
    items: PlexMediaItem[];
}

export interface GenreGroup {
    genre: string;
    items: PlexMediaItem[];
}

export interface TmdbGenreGroup {
    genre: string;
    genre_id: string;
    items: TmdbItem[];
}

export interface PlexCollection {
    ratingKey: string;
    key: string;
    title: string;
    type: string;
    subtype?: string;
    thumb?: string;
    art?: string;
    childCount?: number;
    minYear?: number;
    maxYear?: number;
    summary?: string;
    /** Smart collections are filled from a saved filter (`content`). */
    smart?: boolean | string;
    content?: string;
    librarySectionID?: number | string;
    librarySectionTitle?: string;
    titleSort?: string;
}

export interface PlexPlaylist {
    ratingKey: string;
    key: string;
    title: string;
    summary?: string;
    /** Smart playlists are built from a filter; their items cannot be edited. */
    smart?: boolean;
    /** A smart playlist's filter, as a `server://` URI. */
    content?: string;
    type: string;
    playlistType?: string;
    thumb?: string;
    composite?: string;
    duration?: number;
    leafCount?: number;
}

// TMDB detail types
export interface TmdbGenre {
    id: number;
    name: string;
}

export interface TmdbCastMember {
    id: number;
    name: string;
    character: string;
    profile_path: string | null;
    order: number;
}

export interface TmdbCrewMember {
    id: number;
    name: string;
    job: string;
    department: string;
    profile_path: string | null;
}

export interface TmdbCredits {
    cast: TmdbCastMember[];
    crew: TmdbCrewMember[];
}

export interface TmdbExternalIds {
    imdb_id?: string | null;
    tvdb_id?: number | null;
}

export interface TmdbMovieDetail {
    id: number;
    title: string;
    overview: string;
    poster_path: string | null;
    backdrop_path: string | null;
    release_date: string;
    runtime: number | null;
    vote_average: number;
    genres: TmdbGenre[];
    tagline: string;
    status: string;
    credits: TmdbCredits;
    videos: { results: TmdbVideo[] };
    external_ids: TmdbExternalIds;
}

export interface TmdbSeasonSummary {
    id: number;
    season_number: number;
    name: string;
    overview: string;
    poster_path: string | null;
    episode_count: number;
    air_date: string | null;
}

export interface TmdbTvDetail {
    id: number;
    name: string;
    overview: string;
    poster_path: string | null;
    backdrop_path: string | null;
    first_air_date: string;
    vote_average: number;
    genres: TmdbGenre[];
    tagline: string;
    status: string;
    number_of_seasons: number;
    seasons: TmdbSeasonSummary[];
    credits: TmdbCredits;
    videos: { results: TmdbVideo[] };
    external_ids: TmdbExternalIds;
}

export interface TmdbEpisode {
    id: number;
    episode_number: number;
    name: string;
    overview: string;
    still_path: string | null;
    air_date: string | null;
    runtime: number | null;
    vote_average: number;
    season_number: number;
}

export interface TmdbSeasonDetail {
    id: number;
    season_number: number;
    name: string;
    overview: string;
    poster_path: string | null;
    air_date: string | null;
    episodes: TmdbEpisode[];
}

export interface TmdbPersonCredit {
    id: number;
    media_type: "movie" | "tv";
    title?: string;
    name?: string;
    character?: string;
    job?: string;
    department?: string;
    poster_path: string | null;
    backdrop_path: string | null;
    release_date?: string;
    first_air_date?: string;
    vote_average: number;
    vote_count: number;
    popularity: number;
    genre_ids: number[];
    episode_count?: number;
    credit_id: string;
}

export interface TmdbImage {
    file_path: string;
    aspect_ratio: number;
    width: number;
    height: number;
    vote_average?: number;
}

export interface TmdbPersonExternalIds {
    imdb_id?: string | null;
    instagram_id?: string | null;
    twitter_id?: string | null;
    tiktok_id?: string | null;
}

export interface TmdbPerson {
    id: number;
    name: string;
    biography: string;
    birthday: string | null;
    deathday: string | null;
    place_of_birth: string | null;
    known_for_department: string;
    profile_path: string | null;
    also_known_as: string[];
    homepage: string | null;
    external_ids?: TmdbPersonExternalIds;
    images?: { profiles: TmdbImage[] };
    tagged_images?: { results: (TmdbImage & { media_type?: string })[] };
    combined_credits?: { cast: TmdbPersonCredit[]; crew: TmdbPersonCredit[] };
}

/** TMDB id → Plex rating key, per kind. */
export interface PlexTmdbIndex {
    movie: Record<string, string>;
    tv: Record<string, string>;
}

// Sonarr/Radarr types
export interface QualityProfile {
    id: number;
    name: string;
}

export interface RootFolder {
    id: number;
    path: string;
    freeSpace: number;
}

export interface SonarrSeason {
    seasonNumber: number;
    monitored: boolean;
    statistics?: {
        episodeCount: number;
        episodeFileCount: number;
        totalEpisodeCount: number;
        percentOfEpisodes: number;
    };
}

export interface SonarrSeries {
    id: number;
    title: string;
    titleSlug: string;
    tvdbId: number;
    tmdbId: number;
    monitored: boolean;
    seasons: SonarrSeason[];
    qualityProfileId: number;
    rootFolderPath: string;
    seriesType: string;
    seasonFolder: boolean;
    path: string;
    added: string;
    monitorNewItems?: "all" | "none";
    tags?: number[];
    year?: number;
    images?: ArrImage[];
    statistics?: { sizeOnDisk?: number; episodeFileCount?: number };
}

export interface SonarrEpisode {
    id: number;
    seriesId: number;
    seasonNumber: number;
    episodeNumber: number;
    title: string;
    overview: string;
    monitored: boolean;
    hasFile: boolean;
    /** 0 without a file. */
    episodeFileId?: number;
    airDate: string | null;
    airDateUtc: string | null;
}

export interface RadarrMovie {
    id: number;
    title: string;
    year?: number;
    titleSlug: string;
    tmdbId: number;
    imdbId: string;
    monitored: boolean;
    hasFile: boolean;
    qualityProfileId: number;
    rootFolderPath: string;
    path: string;
    added: string;
    minimumAvailability: string;
    tags?: number[];
    sizeOnDisk?: number;
}

// Release types (manual search results)
export interface ReleaseQuality {
    quality: {
        id: number;
        name: string;
    };
}

export interface ReleaseResource {
    guid: string;
    title: string;
    indexer: string;
    indexerId: number;
    size: number;
    age: number;
    ageHours: number;
    ageMinutes: number;
    quality: ReleaseQuality;
    languages?: { id: number; name: string }[];
    seeders?: number;
    leechers?: number;
    protocol: "usenet" | "torrent";
    approved: boolean;
    rejections?: string[];
    publishDate: string;
    downloadUrl?: string;
    infoUrl?: string;
    indexerFlags?: number;
    customFormatScore?: number;
}

// Queue types (download progress)
export interface QueueItem {
    id: number;
    seriesId?: number;
    episodeId?: number;
    movieId?: number;
    title: string;
    status: string;
    trackedDownloadStatus?: string;
    trackedDownloadState?: string;
    size: number;
    sizeleft: number;
    timeleft?: string;
    estimatedCompletionTime?: string;
    protocol: string;
    downloadClient?: string;
    indexer?: string;
    quality: ReleaseQuality;
}

export interface QueueResponse {
    page: number;
    pageSize: number;
    totalRecords: number;
    records: QueueItem[];
}

// Calendar types
export interface ArrImage {
    coverType: string;
    url?: string;
    remoteUrl?: string;
}

export interface SonarrCalendarSeries {
    id: number;
    title: string;
    tmdbId?: number;
    tvdbId?: number;
    images: ArrImage[];
    monitored: boolean;
}

export interface SonarrCalendarEpisode extends SonarrEpisode {
    series: SonarrCalendarSeries;
}

export interface RadarrCalendarMovie extends RadarrMovie {
    status: string;
    inCinemas?: string;
    physicalRelease?: string;
    digitalRelease?: string;
    genres?: string[];
    certification?: string;
    images: ArrImage[];
}

export type CalendarEventStatus =
    | "downloaded"
    | "missing_monitored"
    | "missing_unmonitored"
    | "unaired"
    | "downloaded_unmonitored"
    | "unreleased";

export interface CalendarEvent {
    id: string;
    type: "tv" | "movie";
    /** Local calendar day (yyyy-MM-dd) the event lands on */
    date: string;
    /** Local air time for TV episodes, e.g. "9:00 PM" */
    time?: string;
    title: string;
    subtitle?: string;
    status: CalendarEventStatus;
    posterUrl: string | null;
    isSeasonPremiere?: boolean;
    isSeriesPremiere?: boolean;
    sonarrEpisode?: SonarrCalendarEpisode;
    radarrMovie?: RadarrCalendarMovie;
}

/** One artwork option for an item, from Plex's poster/art/logo/theme lists. */
export interface PlexArtwork {
    key: string;
    ratingKey?: string;
    thumb?: string;
    selected?: boolean;
    provider?: string;
}

export type ArtworkKind = "poster" | "art" | "logo" | "theme";

/** Body of PUT /api/metadata/{id}. Tags are complete desired lists. */
export interface MetadataEdit {
    fields?: Record<string, string>;
    locks?: Record<string, boolean>;
    tags?: Record<string, string[]>;
}

/** One candidate from GET /api/metadata/{id}/matches (Plex's SearchResult). */
export interface PlexMatchResult {
    guid: string;
    name: string;
    year?: number;
    score?: number;
    thumb?: string;
    matched?: boolean;
    summary?: string;
}

/** One of Plex's per-item advanced settings (Edit → Advanced). */
export interface PlexItemSetting {
    id: string;
    label: string;
    summary?: string;
    type: "bool" | "int" | "text" | string;
    default?: string | number | boolean;
    value?: string | number | boolean;
    /** "value:Label|value:Label" for a choice. */
    enumValues?: string;
    advanced?: boolean;
    group?: string;
}

// Sonarr/Radarr management
/** One stream on the Plex server now (`GET /api/plex/sessions`, admin only). */
export interface PlexNowPlaying {
    sessionKey: string;
    /** Needed to stop the stream. */
    sessionId?: string | null;
    ratingKey: string;
    grandparentRatingKey?: string | null;
    type: string;
    title: string;
    grandparentTitle?: string | null;
    parentIndex?: number | null;
    index?: number | null;
    year?: number | null;
    thumb?: string | null;
    duration: number;
    viewOffset: number;
    state: "playing" | "paused" | "buffering" | string;
    user: string;
    userThumb?: string | null;
    player: string;
    product?: string | null;
    local: boolean;
    decision: "directplay" | "copy" | "transcode";
    bandwidthKbps?: number | null;
    details: PlexStreamDetails;
}

/** One stream of a session and how Plex delivers it. */
export interface PlexStreamInfo {
    /** Plex's label, for example "1080p (H.264)". */
    title: string;
    decision: "directplay" | "copy" | "transcode" | "burn" | string;
    /** What the player receives, when it differs. */
    target?: string | null;
    reasons: string[];
}

export interface PlexStreamDetails {
    device?: string | null;
    platform?: string | null;
    platformVersion?: string | null;
    productVersion?: string | null;
    address?: string | null;
    publicAddress?: string | null;
    location?: "lan" | "wan" | string | null;
    secure?: boolean | null;
    relayed?: boolean | null;
    container?: string | null;
    mediaBitrate?: number | null;
    video?: PlexStreamInfo | null;
    audio?: PlexStreamInfo | null;
    subtitle?: PlexStreamInfo | null;
    transcode?: {
        speed?: number | null;
        throttled: boolean;
        progress?: number | null;
        container?: string | null;
        protocol?: string | null;
        hwDecoding?: string | null;
        hwEncoding?: string | null;
        hwFullPipeline: boolean;
    } | null;
}

/** A Playarr watch party room, for the dashboard (`GET /api/plex/sessions/rooms`). */
export interface WatchPartyRoomSummary {
    id: string;
    name?: string | null;
    host: string;
    mediaId: string;
    mediaTitle?: string | null;
    status: "idle" | "loading" | "watching" | "paused" | string;
    positionMs: number;
    durationMs: number;
    participants: { userId: number; username: string; thumb: string }[];
    createdAt: string;
}

/** CPU and memory use in percent (`GET /api/plex/statistics/resources`). */
export interface ResourcePoint {
    /** Unix seconds. */
    at: number;
    hostCpu: number;
    processCpu: number;
    hostMemory: number;
    processMemory: number;
}

export type BandwidthRange = "live" | "day" | "month" | "quarter" | "year";

export interface BandwidthShare {
    name: string;
    platform?: string | null;
    local: number;
    remote: number;
}

/** Bytes sent by the server (`GET /api/plex/statistics/bandwidth`). */
export interface BandwidthSummary {
    points: { at: number; local: number; remote: number }[];
    byUser: BandwidthShare[];
    byDevice: BandwidthShare[];
    totalLocal: number;
    totalRemote: number;
}

/** One play from Plex's watch history (`GET /api/plex/history`). */
export interface WatchHistoryEntry {
    id: string;
    rating_key: string | null;
    /** The show for an episode, the artist for a track; else the item itself. */
    group_key: string | null;
    group_title: string;
    title: string;
    subtitle: string | null;
    kind: string;
    thumb: string | null;
    /** Unix seconds. */
    viewed_at: number;
    account_id: number | null;
    user: string;
    device: string | null;
    platform: string | null;
    library_key: string | null;
}

export interface WatchHistoryPage {
    total: number;
    items: WatchHistoryEntry[];
}

export interface WatchHistoryFilters {
    account?: number;
    library?: string;
    days?: number;
}

export interface DayValue {
    /** YYYY-MM-DD */
    day: string;
    value: number;
}

export interface PlayCount {
    key: string;
    label: string;
    plays: number;
}

/** Viewing statistics (`GET /api/plex/history/stats`). */
export interface WatchStats {
    plays: number;
    users: number;
    titles: number;
    /** The period had more plays than Playarr read. */
    truncated: boolean;
    by_day: DayValue[];
    by_hour: number[];
    /** Monday first. */
    by_weekday: number[];
    by_platform: PlayCount[];
    top_titles: { key: string | null; title: string; kind: string; thumb: string | null; plays: number; users: number }[];
    top_users: PlayCount[];
    peak_streams: DayValue[];
    library_sizes: { key: string; title: string; kind: string; points: DayValue[] }[];
}

/** What deleting a Plex item would remove (`GET /api/metadata/{id}/deletion`). */
export interface PlexDeletionPreview {
    allowed: boolean;
    title: string;
    type: string;
    fileCount: number;
    totalSize: number;
    files: { path: string; size: number }[];
}

export interface ArrQuality {
    quality: { id: number; name: string; source?: string; resolution?: number };
    revision?: { version: number; real: number; isRepack?: boolean };
}

/** One Sonarr or Radarr history event. */
export interface ArrHistoryRecord {
    id: number;
    eventType: string;
    date: string;
    sourceTitle: string;
    downloadId?: string;
    quality?: ArrQuality;
    data?: Record<string, string | undefined>;
    seriesId?: number;
    episodeId?: number;
    movieId?: number;
    series?: { id: number; title: string; images?: { coverType: string; url?: string; remoteUrl?: string }[] };
    episode?: { seasonNumber: number; episodeNumber: number; title: string };
    movie?: { id: number; title: string; year?: number; images?: { coverType: string; url?: string; remoteUrl?: string }[] };
}

/** A release Sonarr or Radarr won't grab again (`GET /api/{svc}/blocklist`). */
/** One finding of Sonarr's or Radarr's health checks. */
export interface ArrHealthCheck {
    source: string;
    type: "ok" | "notice" | "warning" | "error";
    message: string;
    wikiUrl?: string;
}

export interface ArrDisk {
    path: string;
    label?: string;
    freeSpace: number;
    totalSpace: number;
}

export interface ArrSystemStatus {
    appName: string;
    instanceName?: string;
    version: string;
    branch?: string;
    startTime?: string;
    osName?: string;
    osVersion?: string;
    isDocker?: boolean;
    runtimeName?: string;
    runtimeVersion?: string;
    packageUpdateMechanism?: string;
    updateMechanism?: string;
    packageAuthor?: string;
}

export interface ArrTask {
    id: number;
    name: string;
    taskName: string;
    /** Minutes between runs. */
    interval: number;
    lastExecution?: string;
    lastStartTime?: string;
    /** "hh:mm:ss.fffffff" */
    lastDuration?: string;
    nextExecution?: string;
}

export interface ArrBackup {
    id: number;
    name: string;
    path: string;
    type: "scheduled" | "manual" | "update";
    size: number;
    time: string;
}

export interface ArrUpdate {
    version: string;
    branch: string;
    releaseDate: string;
    installed: boolean;
    installedOn?: string;
    installable: boolean;
    latest: boolean;
    changes?: { new?: string[]; fixed?: string[] } | null;
}

export interface ArrLogEntry {
    id: number;
    time: string;
    level: string;
    logger: string;
    message: string;
    exception?: string;
    exceptionType?: string;
}

/** A folder in a root folder that no series or movie uses yet. */
export interface UnmappedFolder {
    name: string;
    path: string;
    relativePath: string;
}

/** A root folder as Sonarr or Radarr reports it, with its unmapped folders. */
export interface ArrRootFolder extends RootFolder {
    accessible?: boolean;
    unmappedFolders?: UnmappedFolder[];
}

/**
 * A series or movie found by the arr's lookup. `id` is set when it is already
 * in the arr; the rest is passed back as it came when adding it.
 */
export interface ArrLookup {
    id?: number;
    title: string;
    year?: number;
    tvdbId?: number;
    tmdbId?: number;
    overview?: string;
    network?: string;
    studio?: string;
    folder?: string;
    path?: string;
    images?: { coverType: string; url?: string; remoteUrl?: string }[];
    seasons?: { seasonNumber: number; monitored: boolean }[];
    [key: string]: unknown;
}

export interface ArrBlocklistItem {
    id: number;
    date: string;
    sourceTitle: string;
    message?: string;
    indexer?: string;
    protocol?: string;
    quality?: ArrQuality;
    languages?: { id: number; name: string }[];
    episodeIds?: number[];
    seriesId?: number;
    movieId?: number;
    series?: ArrHistoryRecord["series"];
    movie?: ArrHistoryRecord["movie"];
}

/** A file Sonarr or Radarr has for a series or movie (`GET /api/{svc}/files`). */
export interface ArrMediaFile {
    id: number;
    seasonNumber?: number;
    relativePath?: string;
    path?: string;
    size: number;
    dateAdded?: string;
    releaseGroup?: string;
    quality?: ArrQuality;
    languages?: { id: number; name: string }[];
    customFormats?: { id: number; name: string }[];
    customFormatScore?: number;
    qualityCutoffNotMet?: boolean;
    mediaInfo?: {
        audioChannels?: number;
        audioCodec?: string;
        resolution?: string;
        videoCodec?: string;
        videoDynamicRangeType?: string;
    };
}

/** A file whose name differs from the naming settings; paths are within the title's folder. */
export interface ArrRename {
    seasonNumber?: number;
    episodeFileId?: number;
    movieFileId?: number;
    existingPath: string;
    newPath: string;
}

/** A file Sonarr or Radarr can import by hand (`GET /api/{svc}/manualimport`). */
export interface ArrManualImportItem {
    id: number;
    path: string;
    relativePath?: string;
    folderName?: string;
    name?: string;
    size: number;
    series?: { id: number; title: string };
    seasonNumber?: number;
    episodes?: { id: number; seasonNumber: number; episodeNumber: number; title: string }[];
    movie?: { id: number; title: string; year?: number };
    releaseGroup?: string;
    quality?: ArrQuality;
    languages?: { id: number; name: string }[];
    downloadId?: string;
    indexerFlags?: number;
    releaseType?: string;
    rejections?: { reason: string; type: string }[];
}

export interface ArrQualityDefinition {
    id: number;
    title: string;
    weight: number;
    quality: { id: number; name: string; source?: string; resolution?: number };
}

export interface ArrTag {
    id: number;
    label: string;
}

export interface ArrStatusMessage {
    title: string;
    messages: string[];
}

export interface ArrQueueItem extends QueueItem {
    statusMessages?: ArrStatusMessage[];
    errorMessage?: string;
    downloadId?: string;
    added?: string;
    series?: SonarrCalendarSeries;
    episode?: SonarrEpisode;
    movie?: RadarrMovie & { year?: number; images?: ArrImage[] };
}

export interface ArrPage<T> {
    page: number;
    pageSize: number;
    totalRecords: number;
    records: T[];
}

/** A record of Sonarr's Wanted lists (an episode with its series). */
export interface SonarrWantedEpisode extends SonarrEpisode {
    series?: SonarrCalendarSeries;
    episodeFile?: { quality?: ReleaseQuality };
}

/** A record of Radarr's Wanted lists (a movie). */
export interface RadarrWantedMovie extends RadarrMovie {
    year?: number;
    images?: ArrImage[];
    movieFile?: { quality?: ReleaseQuality };
}

/** A movie of a Radarr collection; `movieId` is set when it is in the library. */
export interface RadarrCollectionMovie {
    tmdbId: number;
    title: string;
    year?: number;
    runtime?: number;
    poster?: string | null;
    isExcluded: boolean;
    movieId?: number | null;
    hasFile: boolean;
    monitored: boolean;
}

/** A TMDB collection as Radarr keeps it, with the settings used to add its movies. */
export interface RadarrCollection {
    id: number;
    title: string;
    tmdbId: number;
    overview?: string;
    poster?: string | null;
    monitored: boolean;
    rootFolderPath: string;
    qualityProfileId: number;
    minimumAvailability: string;
    searchOnAdd: boolean;
    movies: RadarrCollectionMovie[];
}

export type RadarrCollectionChange = Partial<Pick<RadarrCollection, "monitored" | "qualityProfileId" | "rootFolderPath" | "minimumAvailability" | "searchOnAdd">>;

/** A trailer or pre-roll played before a movie (`/media/{id}/cinema`). */
export interface CinemaItem {
    ratingKey: string;
    title: string;
    /** Cinema trailers, or the server's own pre-roll videos. */
    kind: "trailer" | "preroll";
    duration: number;
    thumb?: string | null;
    year?: number | null;
}
