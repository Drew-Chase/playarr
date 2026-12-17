use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppConfig {
    #[serde(default)]
    pub plex: PlexConfig,
    #[serde(default)]
    pub sonarr: SonarrConfig,
    #[serde(default)]
    pub radarr: RadarrConfig,
    #[serde(default)]
    pub download_clients: Vec<DownloadClientConfig>,
    /// Server-only secrets. Never included in API responses.
    #[serde(default)]
    pub security: SecurityConfig,
    /// The built-in Usenet downloader.
    #[serde(default)]
    pub usenet: UsenetConfig,
    /// Newznab indexers searched from Playarr.
    #[serde(default)]
    pub indexers: Vec<IndexerConfig>,
    /// Rules that download new releases from the indexers' feeds.
    #[serde(default)]
    pub rss: RssConfig,
    /// When the machine Playarr runs on is short of something.
    #[serde(default)]
    pub monitoring: MonitoringConfig,
    #[serde(default)]
    pub notifications: Vec<NotificationTarget>,
    #[serde(default)]
    pub updates: UpdatesConfig,
    /// Backups of the settings and database.
    #[serde(default)]
    pub backups: BackupsConfig,
    /// Playarr's own index of Usenet headers.
    #[serde(default)]
    pub header_index: HeaderIndexConfig,
    /// How the phone and TV apps find this server.
    #[serde(default)]
    pub apps: AppsConfig,
}

/// How the phone and TV apps find this server.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppsConfig {
    /// Announce the server on the local network (mDNS, `_playarr._tcp`) so
    /// apps list it without typing an address.
    #[serde(default = "default_true")]
    pub announce: bool,
    /// The address apps use away from home, such as
    /// `https://playarr.example.com`; empty when there is none.
    #[serde(default)]
    pub public_url: String,
}

impl Default for AppsConfig {
    fn default() -> Self {
        Self { announce: true, public_url: String::new() }
    }
}

/// Reading headers from newsgroups and making releases of them.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HeaderIndexConfig {
    #[serde(default)]
    pub enabled: bool,
    /// The news server to read from; empty for the first one that is on.
    #[serde(default)]
    pub server_id: String,
    #[serde(default = "default_header_minutes")]
    pub every_minutes: u32,
    /// How many of the newest articles a newly added group starts with.
    #[serde(default = "default_header_initial")]
    pub initial_articles: u64,
    /// The most new articles read from one group in one run.
    #[serde(default = "default_header_max")]
    pub max_articles_per_run: u64,
    /// Go back this many days in each group; 0 for none.
    #[serde(default)]
    pub backfill_days: u32,
    /// The most older articles read from one group in one run.
    #[serde(default = "default_header_backfill")]
    pub backfill_per_run: u64,
    /// A post nobody adds to any more becomes a release when at least this
    /// share of it (percent) was found.
    #[serde(default = "default_header_completion")]
    pub min_completion: u32,
    /// Smaller posts are dropped.
    #[serde(default = "default_header_min_size")]
    pub min_size_mb: u32,
}

fn default_header_minutes() -> u32 {
    15
}
fn default_header_initial() -> u64 {
    20_000
}
fn default_header_max() -> u64 {
    200_000
}
fn default_header_backfill() -> u64 {
    20_000
}
fn default_header_completion() -> u32 {
    95
}
fn default_header_min_size() -> u32 {
    20
}

impl Default for HeaderIndexConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            server_id: String::new(),
            every_minutes: default_header_minutes(),
            initial_articles: default_header_initial(),
            max_articles_per_run: default_header_max(),
            backfill_days: 0,
            backfill_per_run: default_header_backfill(),
            min_completion: default_header_completion(),
            min_size_mb: default_header_min_size(),
        }
    }
}

/// Scheduled backups of the settings and database.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupsConfig {
    #[serde(default = "default_true")]
    pub scheduled: bool,
    /// Days between scheduled backups.
    #[serde(default = "default_backup_days")]
    pub every_days: u32,
    /// How many scheduled backups to keep.
    #[serde(default = "default_backup_keep")]
    pub keep: u32,
}

fn default_backup_days() -> u32 {
    7
}

fn default_backup_keep() -> u32 {
    5
}

impl Default for BackupsConfig {
    fn default() -> Self {
        Self {
            scheduled: true,
            every_days: default_backup_days(),
            keep: default_backup_keep(),
        }
    }
}

/// Looking for new versions of Playarr and Plex.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdatesConfig {
    /// Twice a day, without being asked.
    #[serde(default = "default_true")]
    pub check: bool,
}

impl Default for UpdatesConfig {
    fn default() -> Self {
        Self { check: true }
    }
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum NotifyService {
    Discord,
    Slack,
    Telegram,
    Ntfy,
    Gotify,
    Email,
    #[default]
    Webhook,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum SmtpSecurity {
    /// Encrypted from the start, usually port 465
    #[default]
    Tls,
    /// Encrypted after connecting, usually port 587
    Starttls,
    None,
}

/// Where notifications go. Which fields count depends on the service.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct NotificationTarget {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub service: NotifyService,
    /// The events it gets, such as `request.created`
    pub events: Vec<String>,
    /// The webhook's address, the server's, or the mail server's name
    pub url: String,
    /// A token, the SMTP password, or a webhook's Authorization header
    pub secret: String,
    /// Telegram's chat id, ntfy's topic, or email addresses
    pub recipient: String,
    /// The rest is for email
    pub username: String,
    pub sender: String,
    /// 0 for the usual one
    pub port: u16,
    pub security: SmtpSecurity,
}

/// Thresholds for alerts about the machine. Zero turns one off.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct MonitoringConfig {
    /// A disk with less free space than either of these is low.
    pub disk_free_gb: u32,
    pub disk_free_percent: u32,
    /// Average use over the last `minutes`.
    pub cpu_percent: u32,
    pub memory_percent: u32,
    pub minutes: u32,
}

impl Default for MonitoringConfig {
    fn default() -> Self {
        Self {
            disk_free_gb: 10,
            disk_free_percent: 0,
            // Transcoding is meant to use all of it.
            cpu_percent: 0,
            memory_percent: 95,
            minutes: 5,
        }
    }
}

/// RSS sync: how often, and what to download.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RssConfig {
    #[serde(default)]
    pub enabled: bool,
    /// 10 minutes to a day.
    #[serde(default = "default_rss_interval")]
    pub interval_minutes: u32,
    /// The first one that matches a release decides.
    #[serde(default)]
    pub rules: Vec<RssRule>,
}

impl Default for RssConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            interval_minutes: default_rss_interval(),
            rules: Vec::new(),
        }
    }
}

fn default_rss_interval() -> u32 {
    30
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct RssRule {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Indexer ids; empty means all that have RSS on.
    #[serde(default)]
    pub indexers: Vec<String>,
    /// Newznab categories; a round thousand includes its subcategories.
    #[serde(default)]
    pub categories: Vec<u32>,
    /// Regular expressions on the release's name, ignoring case.
    #[serde(default)]
    pub must_match: String,
    #[serde(default)]
    pub must_not_match: String,
    #[serde(default)]
    pub min_size_mb: Option<u32>,
    #[serde(default)]
    pub max_size_mb: Option<u32>,
    /// Only the first release of each episode or movie.
    #[serde(default = "default_true")]
    pub once: bool,
    /// The downloader's category; empty for its default.
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub priority: Option<UsenetPriority>,
    #[serde(default)]
    pub paused: bool,
}

impl Default for RssRule {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            enabled: true,
            indexers: Vec::new(),
            categories: Vec::new(),
            must_match: String::new(),
            must_not_match: String::new(),
            min_size_mb: None,
            max_size_mb: None,
            once: true,
            category: String::new(),
            priority: None,
            paused: false,
        }
    }
}

/// A Newznab indexer. The API key is a secret.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct IndexerConfig {
    #[serde(default = "generate_client_id")]
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub url: String,
    #[serde(default = "default_api_path")]
    pub api_path: String,
    #[serde(default)]
    pub api_key: String,
    /// Newznab categories searched when a search names none.
    #[serde(default)]
    pub categories: Vec<u32>,
    /// 1 is searched and preferred first; ties keep list order.
    #[serde(default = "default_indexer_priority")]
    pub priority: u32,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub enable_rss: bool,
    /// Used by searches started from Playarr's search page.
    #[serde(default = "default_true")]
    pub enable_interactive: bool,
    /// Used by searches Playarr starts on its own.
    #[serde(default = "default_true")]
    pub enable_automatic: bool,
    /// Requests per day (UTC); none means unlimited.
    #[serde(default)]
    pub api_limit: Option<u32>,
    /// NZB downloads per day (UTC); none means unlimited.
    #[serde(default)]
    pub grab_limit: Option<u32>,
    #[serde(default = "default_indexer_timeout")]
    pub timeout_secs: u32,
}

impl Default for IndexerConfig {
    fn default() -> Self {
        Self {
            id: generate_client_id(),
            name: String::new(),
            url: String::new(),
            api_path: default_api_path(),
            api_key: String::new(),
            categories: Vec::new(),
            priority: default_indexer_priority(),
            enabled: true,
            enable_rss: true,
            enable_interactive: true,
            enable_automatic: true,
            api_limit: None,
            grab_limit: None,
            timeout_secs: default_indexer_timeout(),
        }
    }
}

fn default_api_path() -> String {
    "/api".into()
}
fn default_indexer_priority() -> u32 {
    25
}
fn default_indexer_timeout() -> u32 {
    30
}

/// The built-in Usenet downloader: news servers, categories, folders and
/// post-processing. Passwords and the API key are secrets.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UsenetConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub servers: Vec<NewsServerConfig>,
    #[serde(default)]
    pub categories: Vec<UsenetCategory>,
    /// Where jobs download to before post-processing.
    #[serde(default)]
    pub incomplete_dir: String,
    /// Where finished jobs go (in a category folder when the category has one).
    #[serde(default)]
    pub complete_dir: String,
    /// NZB files dropped here are added to the queue and the file removed.
    #[serde(default)]
    pub watch_dir: String,
    /// Key for the SABnzbd-compatible API that Sonarr and Radarr use.
    #[serde(default)]
    pub api_key: String,
    /// Decoded articles waiting to be written, in MiB.
    #[serde(default = "default_article_cache_mb")]
    pub article_cache_mb: u64,
    /// Downloading waits while a download folder has less free space than this.
    #[serde(default = "default_min_free_gb")]
    pub min_free_gb: u32,
    /// Octal permissions of finished folders, such as `775`; files get the same
    /// without the execute bits. Empty: leave them as they are. Not on Windows.
    #[serde(default)]
    pub permissions: String,
    /// The line's speed in MB/s, for limits in percent. 0: not known.
    #[serde(default)]
    pub line_speed: f64,
    /// The speed limit until the schedule changes it.
    #[serde(default)]
    pub speed_limit: SpeedLimit,
    #[serde(default)]
    pub schedule: Vec<ScheduleEntry>,
    #[serde(default)]
    pub post: PostProcessingConfig,
}

impl Default for UsenetConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            servers: Vec::new(),
            categories: Vec::new(),
            incomplete_dir: String::new(),
            complete_dir: String::new(),
            watch_dir: String::new(),
            api_key: String::new(),
            article_cache_mb: default_article_cache_mb(),
            min_free_gb: default_min_free_gb(),
            permissions: String::new(),
            line_speed: 0.0,
            speed_limit: SpeedLimit::default(),
            schedule: Vec::new(),
            post: PostProcessingConfig::default(),
        }
    }
}

fn default_min_free_gb() -> u32 {
    1
}

fn default_article_cache_mb() -> u64 {
    128
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct NewsServerConfig {
    /// Stable id, so a saved password survives renaming the server.
    #[serde(default = "generate_client_id")]
    pub id: String,
    #[serde(default)]
    pub name: String,
    pub host: String,
    #[serde(default = "default_nntp_port")]
    pub port: u16,
    #[serde(default = "default_true")]
    pub tls: bool,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default = "default_connections")]
    pub connections: u32,
    /// 0 is the primary; higher numbers are fill servers, asked only for
    /// articles the servers before them don't have.
    #[serde(default)]
    pub priority: u32,
    /// Days of retention; 0 means unknown/unlimited.
    #[serde(default)]
    pub retention_days: u32,
    /// Optional servers are skipped while they are down; required servers are
    /// waited for.
    #[serde(default)]
    pub optional: bool,
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Commands sent before reading the first reply (1 turns pipelining off).
    #[serde(default = "default_pipeline")]
    pub pipelining: u32,
    /// Stop using the server after this many GB per period; 0: no quota.
    #[serde(default)]
    pub quota_gb: u32,
    #[serde(default)]
    pub quota_period: QuotaPeriod,
    /// Day a week (1 is Monday) or month starts over.
    #[serde(default = "default_reset_day")]
    pub quota_reset_day: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum QuotaPeriod {
    Day,
    Week,
    #[default]
    Month,
    /// A block of data that never starts over.
    Total,
}

fn default_reset_day() -> u32 {
    1
}

/// A download speed limit; 0 means none.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Default)]
pub struct SpeedLimit {
    pub value: f64,
    #[serde(default)]
    pub unit: LimitUnit,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum LimitUnit {
    /// MB per second.
    #[default]
    Mbs,
    /// Of the line's speed.
    Percent,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ScheduleAction {
    Pause,
    Resume,
    Limit,
}

/// Something the downloader does at a set time.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ScheduleEntry {
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// 1 (Monday) to 7; empty means every day.
    #[serde(default)]
    pub days: Vec<u8>,
    /// "HH:MM", in the server's time zone.
    pub time: String,
    pub action: ScheduleAction,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<SpeedLimit>,
}

fn default_nntp_port() -> u16 {
    563
}
fn default_connections() -> u32 {
    8
}
fn default_pipeline() -> u32 {
    2
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord, Default)]
#[serde(rename_all = "lowercase")]
pub enum UsenetPriority {
    Low,
    #[default]
    Normal,
    High,
    Force,
}

impl UsenetPriority {
    /// SABnzbd's numbers: -1 low, 0 normal, 1 high, 2 force.
    pub fn sab_value(self) -> i64 {
        match self {
            Self::Low => -1,
            Self::Normal => 0,
            Self::High => 1,
            Self::Force => 2,
        }
    }

    pub fn from_sab(value: i64) -> Option<Self> {
        match value {
            -1 => Some(Self::Low),
            0 => Some(Self::Normal),
            1 => Some(Self::High),
            2 => Some(Self::Force),
            _ => None,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Low => "Low",
            Self::Normal => "Normal",
            Self::High => "High",
            Self::Force => "Force",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UsenetCategory {
    pub name: String,
    #[serde(default)]
    pub priority: UsenetPriority,
    /// Folder under `complete_dir`, or an absolute path. Empty: the category name.
    #[serde(default)]
    pub folder: String,
    /// Program run after a job in this category finishes, with the job folder
    /// as its first argument. Empty: none.
    #[serde(default)]
    pub script: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PostProcessingConfig {
    /// `par2` (par2cmdline or par2cmdline-turbo) used to repair. Empty: look on PATH.
    #[serde(default)]
    pub par2_path: String,
    /// `7z` used to extract 7z, ZIP and (without unrar) RAR. Empty: look on PATH.
    #[serde(default)]
    pub sevenzip_path: String,
    /// `unrar`, preferred for RAR when present. Empty: look on PATH.
    #[serde(default)]
    pub unrar_path: String,
    /// Passwords tried, in order, on encrypted archives.
    #[serde(default)]
    pub passwords: Vec<String>,
    #[serde(default = "default_true")]
    pub unpack: bool,
    /// Extract an archive set as soon as all of its volumes are downloaded.
    #[serde(default = "default_true")]
    pub direct_unpack: bool,
    /// Delete archives and par2 files after a successful unpack.
    #[serde(default = "default_true")]
    pub delete_archives: bool,
    /// Fail a job early when more articles are missing than par2 can repair.
    #[serde(default = "default_true")]
    pub abort_unrecoverable: bool,
    /// Check that a sample of articles exists before downloading a job.
    #[serde(default = "default_true")]
    pub check_availability: bool,
    /// Keep the files of failed jobs (otherwise they are deleted).
    #[serde(default)]
    pub keep_failed_files: bool,
    /// Name a job's main file after the job when its own name is random.
    #[serde(default = "default_true")]
    pub deobfuscate: bool,
    /// Delete sample videos.
    #[serde(default)]
    pub remove_samples: bool,
    /// File extensions that don't belong in a download, without the dot.
    #[serde(default = "default_unwanted_extensions")]
    pub unwanted_extensions: Vec<String>,
    #[serde(default)]
    pub unwanted_action: UnwantedAction,
    /// Fail a job as soon as its archive turns out to be encrypted and no
    /// password is known.
    #[serde(default = "default_true")]
    pub abort_encrypted: bool,
    /// Script for jobs whose category has none of its own.
    #[serde(default)]
    pub script: String,
    /// Run the script for failed jobs too.
    #[serde(default)]
    pub script_on_failure: bool,
    /// A script that fails makes its job failed.
    #[serde(default)]
    pub script_can_fail: bool,
    #[serde(default = "default_script_timeout")]
    pub script_timeout_minutes: u32,
}

/// What happens to a job with unwanted files in it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum UnwantedAction {
    /// The job fails, so Sonarr and Radarr look for another release.
    #[default]
    Fail,
    Delete,
    Off,
}

fn default_unwanted_extensions() -> Vec<String> {
    [
        "exe", "com", "scr", "pif", "lnk", "bat", "cmd", "vbs", "vbe", "js", "jse", "wsf", "hta",
        "ps1", "msi", "dll", "jar", "apk", "dmg",
    ]
    .map(str::to_string)
    .to_vec()
}

fn default_script_timeout() -> u32 {
    60
}

impl Default for PostProcessingConfig {
    fn default() -> Self {
        Self {
            par2_path: String::new(),
            sevenzip_path: String::new(),
            unrar_path: String::new(),
            passwords: Vec::new(),
            unpack: true,
            direct_unpack: true,
            delete_archives: true,
            abort_unrecoverable: true,
            check_availability: true,
            keep_failed_files: false,
            deobfuscate: true,
            remove_samples: false,
            unwanted_extensions: default_unwanted_extensions(),
            unwanted_action: UnwantedAction::default(),
            abort_encrypted: true,
            script: String::new(),
            script_on_failure: false,
            script_can_fail: false,
            script_timeout_minutes: default_script_timeout(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SecurityConfig {
    /// Hex-encoded key used to sign session cookies. Generated on first start.
    #[serde(default)]
    pub session_secret: String,
    /// What Sonarr and Radarr send to the Newznab endpoint (`/newznab/api`),
    /// which is off while this is empty.
    #[serde(default)]
    pub newznab_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlexConfig {
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub token: String,
    #[serde(default = "generate_client_id")]
    pub client_id: String,
    /// Plex user ID of the admin who completed initial setup
    #[serde(default)]
    pub admin_user_id: i64,
}

fn generate_client_id() -> String {
    uuid::Uuid::new_v4().to_string()
}

impl Default for PlexConfig {
    fn default() -> Self {
        Self {
            url: String::new(),
            token: String::new(),
            client_id: generate_client_id(),
            admin_user_id: 0,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SonarrConfig {
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub api_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct RadarrConfig {
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub api_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadClientConfig {
    pub name: String,
    #[serde(rename = "type")]
    pub client_type: DownloadClientType,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub password: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum DownloadClientType {
    Sabnzbd,
    Nzbget,
    Qbittorrent,
    Transmission,
}

/// A redacted version of AppConfig for API responses (hides secrets)
#[derive(Debug, Serialize)]
pub struct RedactedAppConfig {
    pub plex: RedactedPlexConfig,
    pub sonarr: RedactedSonarrConfig,
    pub radarr: RedactedRadarrConfig,
    pub download_clients: Vec<RedactedDownloadClientConfig>,
}

#[derive(Debug, Serialize)]
pub struct RedactedPlexConfig {
    pub url: String,
    pub has_token: bool,
}

#[derive(Debug, Serialize)]
pub struct RedactedSonarrConfig {
    pub url: String,
    pub has_api_key: bool,
}

#[derive(Debug, Serialize)]
pub struct RedactedRadarrConfig {
    pub url: String,
    pub has_api_key: bool,
}

#[derive(Debug, Serialize)]
pub struct RedactedDownloadClientConfig {
    pub name: String,
    #[serde(rename = "type")]
    pub client_type: DownloadClientType,
    pub url: String,
    pub has_api_key: bool,
    pub has_credentials: bool,
    pub enabled: bool,
}

impl AppConfig {
    pub fn redacted(&self) -> RedactedAppConfig {
        RedactedAppConfig {
            plex: RedactedPlexConfig {
                url: self.plex.url.clone(),
                has_token: !self.plex.token.is_empty(),
            },
            sonarr: RedactedSonarrConfig {
                url: self.sonarr.url.clone(),
                has_api_key: !self.sonarr.api_key.is_empty(),
            },
            radarr: RedactedRadarrConfig {
                url: self.radarr.url.clone(),
                has_api_key: !self.radarr.api_key.is_empty(),
            },
            download_clients: self
                .download_clients
                .iter()
                .map(|c| RedactedDownloadClientConfig {
                    name: c.name.clone(),
                    client_type: c.client_type.clone(),
                    url: c.url.clone(),
                    has_api_key: !c.api_key.is_empty(),
                    has_credentials: !c.username.is_empty() || !c.password.is_empty(),
                    enabled: c.enabled,
                })
                .collect(),
        }
    }
}
