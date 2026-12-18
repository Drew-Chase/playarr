//! Versioned schema changes, applied in order at startup. The number of
//! applied migrations is stored in SQLite's `user_version`.
//!
//! Never edit or reorder a migration that has shipped: add a new one.

use rusqlite::Connection;

const MIGRATIONS: &[&str] = &[
    // 1: users, roles, permissions and the audit log.
    r#"
    CREATE TABLE settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );

    -- Custom roles. The preset roles (owner, admin, manager, user, guest) are
    -- defined in code so new permissions reach them without a migration.
    CREATE TABLE roles (
        id          TEXT PRIMARY KEY,
        name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
        description TEXT NOT NULL DEFAULT '',
        created_at  INTEGER NOT NULL
    );

    CREATE TABLE role_permissions (
        role_id    TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        permission TEXT NOT NULL,
        PRIMARY KEY (role_id, permission)
    );

    -- Everyone who has signed in or was found on the Plex server. `id` is the
    -- Plex account id.
    CREATE TABLE users (
        id         INTEGER PRIMARY KEY,
        uuid       TEXT,
        title      TEXT NOT NULL,
        username   TEXT,
        email      TEXT,
        thumb      TEXT,
        -- owner, home, shared or guest
        kind       TEXT NOT NULL DEFAULT 'shared',
        -- NULL: the default role for new users
        role_id    TEXT,
        disabled   INTEGER NOT NULL DEFAULT 0,
        first_seen INTEGER,
        last_seen  INTEGER
    );

    -- Per-user exceptions to the role: allowed = 1 grants, 0 denies.
    CREATE TABLE user_permissions (
        user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        permission TEXT NOT NULL,
        allowed    INTEGER NOT NULL,
        PRIMARY KEY (user_id, permission)
    );

    CREATE TABLE audit_log (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        at         INTEGER NOT NULL,
        user_id    INTEGER,
        user_title TEXT NOT NULL,
        action     TEXT NOT NULL,
        target     TEXT NOT NULL DEFAULT '',
        detail     TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX audit_log_at ON audit_log (at DESC);
    "#,
    // 2: the built-in Usenet downloader's jobs, their files' progress and
    // per-server transfer totals.
    r#"
    CREATE TABLE usenet_jobs (
        id               TEXT PRIMARY KEY,
        name             TEXT NOT NULL,
        category         TEXT NOT NULL DEFAULT '',
        -- low, normal, high or force
        priority         TEXT NOT NULL,
        -- queued, paused, checking, downloading, verifying, repairing,
        -- unpacking, moving, running, completed or failed
        status           TEXT NOT NULL,
        position         INTEGER NOT NULL,
        password         TEXT,
        nzb_hash         TEXT NOT NULL,
        -- The NZB itself; emptied once a job completes.
        nzb              BLOB NOT NULL,
        source           TEXT NOT NULL DEFAULT '',
        added_at         INTEGER NOT NULL,
        started_at       INTEGER,
        completed_at     INTEGER,
        download_secs    INTEGER NOT NULL DEFAULT 0,
        total_bytes      INTEGER NOT NULL,
        downloaded_bytes INTEGER NOT NULL DEFAULT 0,
        missing_articles INTEGER NOT NULL DEFAULT 0,
        fail_message     TEXT,
        work_dir         TEXT NOT NULL,
        storage          TEXT,
        -- JSON list of post-processing steps
        post_log         TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX usenet_jobs_hash ON usenet_jobs (nzb_hash);
    CREATE INDEX usenet_jobs_done ON usenet_jobs (completed_at DESC);

    -- Bitmaps of each file's segments: downloaded, and missing everywhere.
    CREATE TABLE usenet_files (
        job_id     TEXT NOT NULL REFERENCES usenet_jobs(id) ON DELETE CASCADE,
        idx        INTEGER NOT NULL,
        name       TEXT NOT NULL,
        done       BLOB NOT NULL,
        missing    BLOB NOT NULL,
        -- par2 recovery volumes wait until a repair needs them
        deferred   INTEGER NOT NULL DEFAULT 0,
        crc_errors INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (job_id, idx)
    );

    CREATE TABLE usenet_server_stats (
        server_id TEXT NOT NULL,
        -- YYYY-MM-DD, UTC
        day       TEXT NOT NULL,
        bytes     INTEGER NOT NULL DEFAULT 0,
        articles  INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (server_id, day)
    );
    "#,
    // 3: Newznab indexers: their capabilities, daily use and health.
    r#"
    CREATE TABLE indexer_caps (
        indexer_id TEXT PRIMARY KEY,
        -- JSON of what t=caps returned
        caps       TEXT NOT NULL,
        fetched_at INTEGER NOT NULL
    );

    CREATE TABLE indexer_usage (
        indexer_id TEXT NOT NULL,
        -- YYYY-MM-DD, UTC
        day        TEXT NOT NULL,
        queries    INTEGER NOT NULL DEFAULT 0,
        grabs      INTEGER NOT NULL DEFAULT 0,
        failures   INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (indexer_id, day)
    );

    -- Consecutive failures and the back-off they caused.
    CREATE TABLE indexer_health (
        indexer_id      TEXT PRIMARY KEY,
        failures        INTEGER NOT NULL DEFAULT 0,
        disabled_until  INTEGER,
        last_error      TEXT,
        last_failure_at INTEGER,
        last_success_at INTEGER
    );
    "#,
    // 4: viewing statistics Plex doesn't keep (plex/history.rs).
    r#"
    -- Most streams playing at once in each hour; hour is the Unix time it starts.
    CREATE TABLE stream_peaks (
        hour INTEGER PRIMARY KEY,
        peak INTEGER NOT NULL
    );

    -- Items in each Plex library, sampled once a day.
    CREATE TABLE library_sizes (
        -- YYYY-MM-DD, UTC
        day         TEXT NOT NULL,
        section_key TEXT NOT NULL,
        title       TEXT NOT NULL,
        kind        TEXT NOT NULL,
        items       INTEGER NOT NULL,
        PRIMARY KEY (day, section_key)
    );
    "#,
    // 5: per-user preferences (users/preferences.rs).
    r#"
    CREATE TABLE user_preferences (
        user_id    INTEGER NOT NULL,
        -- navigation or home; the value is a JSON object
        key        TEXT NOT NULL,
        value      TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, key)
    );
    "#,
    // 6: each user's watchlist (watchlist.rs).
    r#"
    CREATE TABLE watchlist (
        id         INTEGER PRIMARY KEY,
        user_id    INTEGER NOT NULL,
        -- movie or tv
        media_type TEXT NOT NULL,
        tmdb_id    INTEGER,
        -- The Plex item, once Plex has the title
        rating_key TEXT,
        title      TEXT NOT NULL,
        year       INTEGER,
        -- TMDB poster path
        poster     TEXT,
        added_at   INTEGER NOT NULL,
        -- When Plex was last searched for the title
        checked_at INTEGER
    );
    CREATE UNIQUE INDEX watchlist_tmdb ON watchlist (user_id, media_type, tmdb_id) WHERE tmdb_id IS NOT NULL;
    CREATE UNIQUE INDEX watchlist_plex ON watchlist (user_id, rating_key) WHERE rating_key IS NOT NULL;
    "#,
    // 7: files whose audio or subtitle track a user picked by hand, which the
    // languages they prefer then leave alone
    r#"
    CREATE TABLE track_picks (
        user_id   INTEGER NOT NULL,
        -- The Plex Part
        part_id   INTEGER NOT NULL,
        audio     INTEGER NOT NULL DEFAULT 0,
        subtitles INTEGER NOT NULL DEFAULT 0,
        picked_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, part_id)
    ) WITHOUT ROWID;
    "#,
    // 8: requests for movies and shows, and how many each role or user may make
    r#"
    CREATE TABLE requests (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id      INTEGER NOT NULL,
        -- movie or tv
        media_type   TEXT NOT NULL,
        tmdb_id      INTEGER NOT NULL,
        tvdb_id      INTEGER,
        title        TEXT NOT NULL,
        year         INTEGER,
        -- TMDB poster path
        poster       TEXT,
        -- pending, adding, approved, available or denied
        status       TEXT NOT NULL,
        -- JSON: quality profile, root folder and the like
        options      TEXT NOT NULL,
        -- Why it was denied
        reason       TEXT,
        requested_at INTEGER NOT NULL,
        decided_by   INTEGER,
        decided_at   INTEGER,
        available_at INTEGER,
        -- The title's id in Radarr or Sonarr, once it was added
        arr_id       INTEGER,
        -- Something happened the user hasn't been told yet
        notice       INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX requests_status ON requests (status);
    CREATE INDEX requests_user ON requests (user_id, requested_at);
    CREATE UNIQUE INDEX requests_open ON requests (media_type, tmdb_id) WHERE status IN ('pending', 'adding');

    CREATE TABLE request_limits (
        -- "role:<id>" or "user:<id>"
        subject TEXT PRIMARY KEY,
        -- Titles within the days; NULL is no limit
        movies  INTEGER,
        shows   INTEGER,
        days    INTEGER NOT NULL
    ) WITHOUT ROWID;

    -- Custom roles that look after Sonarr and Radarr go on without approval
    INSERT INTO role_permissions (role_id, permission)
        SELECT role_id, p.value FROM role_permissions, (SELECT 'requests.auto' AS value UNION ALL SELECT 'requests.manage') p
        WHERE permission = 'arr.manage';
    "#,
    // 9: how much each news server sent for a job, and how often it failed
    r#"
    -- JSON: server id to bytes
    ALTER TABLE usenet_jobs ADD COLUMN servers TEXT NOT NULL DEFAULT '{}';
    -- Articles the server didn't have, and connections that failed
    ALTER TABLE usenet_server_stats ADD COLUMN missing INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE usenet_server_stats ADD COLUMN errors INTEGER NOT NULL DEFAULT 0;
    "#,
    // 10: releases handed to Sonarr and Radarr through the Newznab endpoint
    r#"
    CREATE TABLE newznab_releases (
        -- Hash of the indexer and its own id for the release
        id         TEXT PRIMARY KEY,
        indexer_id TEXT NOT NULL,
        title      TEXT NOT NULL,
        -- Carries the indexer's API key; never leaves the server
        link       TEXT NOT NULL,
        seen_at    INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE INDEX newznab_releases_seen ON newznab_releases (seen_at);
    "#,
    // 11: releases the RSS rules matched, and what the rules looked for then
    r#"
    CREATE TABLE rss_releases (
        id         TEXT PRIMARY KEY,
        rule_id    TEXT NOT NULL,
        rule_name  TEXT NOT NULL,
        title      TEXT NOT NULL,
        -- The episode or movie it is of
        subject    TEXT NOT NULL,
        indexer    TEXT NOT NULL,
        size       INTEGER NOT NULL,
        published  INTEGER,
        -- grabbed, failed, duplicate or skipped
        outcome    TEXT NOT NULL,
        message    TEXT,
        job_id     TEXT,
        attempts   INTEGER NOT NULL,
        at         INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE INDEX rss_releases_at ON rss_releases (at);
    CREATE INDEX rss_releases_subject ON rss_releases (subject, rule_id);
    CREATE TABLE rss_rules (
        id       TEXT PRIMARY KEY,
        criteria TEXT NOT NULL
    ) WITHOUT ROWID;
    "#,
    // 12: indexer response times, and the searches sent to the indexers
    r#"
    -- Total milliseconds of the answered queries, and how many there were
    ALTER TABLE indexer_usage ADD COLUMN response_ms INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE indexer_usage ADD COLUMN answered INTEGER NOT NULL DEFAULT 0;

    CREATE TABLE indexer_searches (
        id         INTEGER PRIMARY KEY,
        at         INTEGER NOT NULL,
        -- interactive (Playarr), automatic (Sonarr and Radarr) or rss
        purpose    TEXT NOT NULL,
        -- search, tv or movie
        kind       TEXT NOT NULL,
        -- What was looked for, readable: "The Bear S02E03", "tmdb:603"
        query      TEXT NOT NULL,
        categories TEXT NOT NULL,
        results    INTEGER NOT NULL,
        elapsed_ms INTEGER NOT NULL,
        -- JSON list of how each indexer did: id, name, status, message, count, elapsed_ms
        indexers   TEXT NOT NULL
    );
    CREATE INDEX indexer_searches_at ON indexer_searches (at);
    "#,
    // 13: each user's calendar feed link (ical.rs)
    r#"
    CREATE TABLE calendar_feeds (
        user_id      INTEGER PRIMARY KEY,
        -- The secret in the link; calendar apps can't sign in
        token        TEXT NOT NULL UNIQUE,
        created_at   INTEGER NOT NULL,
        last_used_at INTEGER
    );
    "#,
    // 14: Playarr's own index of Usenet headers (headers/)
    r#"
    CREATE TABLE header_groups (
        name          TEXT PRIMARY KEY,
        enabled       INTEGER NOT NULL DEFAULT 1,
        -- The article numbers read so far: first..=last
        first_article INTEGER,
        last_article  INTEGER,
        -- Unix times of the oldest and newest post read
        oldest_post   INTEGER,
        newest_post   INTEGER,
        backfill_done INTEGER NOT NULL DEFAULT 0,
        headers       INTEGER NOT NULL DEFAULT 0,
        last_run_at   INTEGER,
        last_error    TEXT,
        added_at      INTEGER NOT NULL
    );
    -- Posts still being put together: a collection is one post of several
    -- files, a binary one file, a part one article.
    CREATE TABLE header_collections (
        id          INTEGER PRIMARY KEY,
        hash        TEXT NOT NULL UNIQUE,
        group_name  TEXT NOT NULL,
        subject     TEXT NOT NULL,
        poster      TEXT NOT NULL,
        total_files INTEGER NOT NULL,
        posted      INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
    );
    CREATE INDEX header_collections_updated ON header_collections (updated_at);
    CREATE TABLE header_binaries (
        id            INTEGER PRIMARY KEY,
        collection_id INTEGER NOT NULL REFERENCES header_collections (id) ON DELETE CASCADE,
        hash          TEXT NOT NULL UNIQUE,
        name          TEXT NOT NULL,
        subject       TEXT NOT NULL,
        file_number   INTEGER NOT NULL,
        total_parts   INTEGER NOT NULL
    );
    CREATE INDEX header_binaries_collection ON header_binaries (collection_id);
    CREATE TABLE header_parts (
        binary_id  INTEGER NOT NULL REFERENCES header_binaries (id) ON DELETE CASCADE,
        part       INTEGER NOT NULL,
        message_id TEXT NOT NULL,
        bytes      INTEGER NOT NULL,
        PRIMARY KEY (binary_id, part)
    ) WITHOUT ROWID;
    CREATE TABLE header_releases (
        id          INTEGER PRIMARY KEY,
        -- The collection's hash
        guid        TEXT NOT NULL UNIQUE,
        name        TEXT NOT NULL,
        -- The name in lower case, words split by single spaces, for searching
        search_name TEXT NOT NULL,
        group_name  TEXT NOT NULL,
        poster      TEXT NOT NULL,
        posted      INTEGER NOT NULL,
        added_at    INTEGER NOT NULL,
        size        INTEGER NOT NULL,
        files       INTEGER NOT NULL,
        -- Share of the articles found, 0-100
        completion  REAL NOT NULL,
        category    INTEGER NOT NULL,
        season      INTEGER,
        episode     INTEGER,
        grabs       INTEGER NOT NULL DEFAULT 0,
        -- The NZB, gzipped
        nzb         BLOB NOT NULL
    );
    CREATE INDEX header_releases_posted ON header_releases (posted);
    "#,
    // 15: apps signed in with a bearer token (devices/)
    r#"
    CREATE TABLE devices (
        id         TEXT PRIMARY KEY,
        user_id    INTEGER NOT NULL,
        name       TEXT NOT NULL,
        platform   TEXT NOT NULL,
        -- SHA-256 of the token, hex; the token itself is never stored
        token_hash TEXT NOT NULL UNIQUE,
        -- What a session cookie would hold: user_id:plex_tv_token:server_token
        session    TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        last_seen  INTEGER NOT NULL
    );
    CREATE INDEX devices_user ON devices (user_id);
    "#,
    // 16: push notifications to the apps (push/)
    r#"
    -- An app's Expo push token. Signing the device out removes it.
    CREATE TABLE push_tokens (
        device_id  TEXT PRIMARY KEY REFERENCES devices (id) ON DELETE CASCADE,
        -- ExponentPushToken[…]
        token      TEXT NOT NULL UNIQUE,
        -- android or ios
        platform   TEXT NOT NULL,
        updated_at INTEGER NOT NULL
    );
    -- Which kinds of push each person wants; a missing row is the default.
    CREATE TABLE push_preferences (
        user_id  INTEGER NOT NULL,
        category TEXT NOT NULL,
        enabled  INTEGER NOT NULL,
        PRIMARY KEY (user_id, category)
    ) WITHOUT ROWID;
    -- What each person was told already, so nothing is sent twice.
    CREATE TABLE push_sent (
        user_id INTEGER NOT NULL,
        key     TEXT NOT NULL,
        sent_at INTEGER NOT NULL,
        PRIMARY KEY (user_id, key)
    ) WITHOUT ROWID;
    CREATE INDEX push_sent_at ON push_sent (sent_at);
    "#,
];

/// How many migrations this build knows: the newest `user_version` it can open.
pub fn count() -> usize {
    MIGRATIONS.len()
}

/// Apply every migration newer than the database's `user_version`, each in its
/// own transaction. Returns how many were applied.
pub fn run(conn: &mut Connection) -> rusqlite::Result<usize> {
    let current: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    let current = usize::try_from(current).unwrap_or(0);
    let mut applied = 0;
    for (index, sql) in MIGRATIONS.iter().enumerate().skip(current) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        // PRAGMA takes no bound parameters; the value is our own index.
        tx.execute_batch(&format!("PRAGMA user_version = {}", index + 1))?;
        tx.commit()?;
        applied += 1;
    }
    Ok(applied)
}
