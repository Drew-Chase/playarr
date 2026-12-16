//! What a user may do in Playarr, and the preset roles built from it.

use serde::{Deserialize, Serialize};

/// One thing a user can be allowed to do. Serialized as its dotted name
/// (`metadata.edit`), which is also what the database stores.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Permission {
    #[serde(rename = "metadata.edit")]
    MetadataEdit,
    #[serde(rename = "subtitles.add")]
    SubtitlesAdd,
    #[serde(rename = "collections.manage")]
    CollectionsManage,
    #[serde(rename = "libraries.manage")]
    LibrariesManage,
    #[serde(rename = "libraries.edit")]
    LibrariesEdit,
    #[serde(rename = "media.delete")]
    MediaDelete,
    #[serde(rename = "arr.request")]
    ArrRequest,
    #[serde(rename = "requests.auto")]
    RequestsAuto,
    #[serde(rename = "requests.manage")]
    RequestsManage,
    #[serde(rename = "arr.manage")]
    ArrManage,
    #[serde(rename = "downloads.manage")]
    DownloadsManage,
    #[serde(rename = "indexers.search")]
    IndexersSearch,
    #[serde(rename = "activity.view")]
    ActivityView,
    #[serde(rename = "dashboard.view")]
    DashboardView,
    #[serde(rename = "streams.terminate")]
    StreamsTerminate,
    #[serde(rename = "settings.manage")]
    SettingsManage,
    #[serde(rename = "users.manage")]
    UsersManage,
}

use Permission::*;

/// Every permission, in the order the roles editor lists them.
pub const ALL: &[Permission] = &[
    MetadataEdit,
    SubtitlesAdd,
    CollectionsManage,
    LibrariesManage,
    LibrariesEdit,
    MediaDelete,
    ArrRequest,
    RequestsAuto,
    RequestsManage,
    ArrManage,
    DownloadsManage,
    IndexersSearch,
    ActivityView,
    DashboardView,
    StreamsTerminate,
    SettingsManage,
    UsersManage,
];

impl Permission {
    pub fn key(self) -> &'static str {
        match self {
            MetadataEdit => "metadata.edit",
            SubtitlesAdd => "subtitles.add",
            CollectionsManage => "collections.manage",
            LibrariesManage => "libraries.manage",
            LibrariesEdit => "libraries.edit",
            MediaDelete => "media.delete",
            ArrRequest => "arr.request",
            RequestsAuto => "requests.auto",
            RequestsManage => "requests.manage",
            ArrManage => "arr.manage",
            DownloadsManage => "downloads.manage",
            IndexersSearch => "indexers.search",
            ActivityView => "activity.view",
            DashboardView => "dashboard.view",
            StreamsTerminate => "streams.terminate",
            SettingsManage => "settings.manage",
            UsersManage => "users.manage",
        }
    }

    pub fn from_key(key: &str) -> Option<Self> {
        ALL.iter().copied().find(|p| p.key() == key)
    }

    /// Short name, used in the roles editor and in "you can't …" errors.
    pub fn label(self) -> &'static str {
        match self {
            MetadataEdit => "Edit metadata and artwork",
            SubtitlesAdd => "Add subtitles",
            CollectionsManage => "Manage collections",
            LibrariesManage => "Scan and refresh libraries",
            LibrariesEdit => "Add, change and remove libraries",
            MediaDelete => "Delete media files",
            ArrRequest => "Request titles",
            RequestsAuto => "Request without approval",
            RequestsManage => "Approve requests",
            ArrManage => "Manage Sonarr and Radarr",
            DownloadsManage => "Manage downloads",
            IndexersSearch => "Search indexers",
            ActivityView => "View downloads and history",
            DashboardView => "View the server dashboard",
            StreamsTerminate => "Stop other people's streams",
            SettingsManage => "Change settings",
            UsersManage => "Manage users and roles",
        }
    }

    pub fn description(self) -> &'static str {
        match self {
            MetadataEdit => {
                "Fix matches, edit details, choose posters and change a title's advanced settings."
            }
            SubtitlesAdd => "Find subtitles online or upload them, for everyone who watches a title.",
            CollectionsManage => "Create and delete collections and change what is in them.",
            LibrariesManage => "Scan, refresh, analyze and empty the trash of libraries, clean bundles and optimize the Plex database.",
            LibrariesEdit => {
                "Create libraries, change their folders, agent and options, and delete them."
            }
            MediaDelete => "Delete files from disk through Plex.",
            ArrRequest => "Ask for movies and shows that aren't in the library.",
            RequestsAuto => "Their requests go to Sonarr and Radarr right away, with the quality and folder they choose.",
            RequestsManage => "See everyone's requests, approve, change or deny them, and set how many people may make.",
            ArrManage => {
                "Edit, monitor, search for, import and remove series and movies, and manage the queue."
            }
            DownloadsManage => {
                "Pause, resume, reorder and add downloads, in the download clients and Playarr's downloader."
            }
            IndexersSearch => "Search the Usenet indexers and see their results.",
            ActivityView => "See the download queue, history and wanted lists.",
            DashboardView => "See who is watching, watch history and statistics, server load and bandwidth.",
            StreamsTerminate => "Stop a stream on the Plex server, with a message to the viewer.",
            SettingsManage => "Change server connections and Playarr's settings.",
            UsersManage => "Change users' roles and access, edit roles and read the audit log.",
        }
    }

    /// Section of the roles editor.
    pub fn group(self) -> &'static str {
        match self {
            MetadataEdit | SubtitlesAdd | CollectionsManage | LibrariesManage | LibrariesEdit | MediaDelete => {
                "Library"
            },
            ArrRequest | RequestsAuto | RequestsManage => "Requests",
            ArrManage | DownloadsManage | IndexersSearch | ActivityView => "Downloads",
            DashboardView | StreamsTerminate => "Server",
            SettingsManage | UsersManage => "Administration",
        }
    }
}

/// A preset role. The owner's role is not assignable.
pub struct Preset {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub permissions: &'static [Permission],
}

pub const OWNER: &str = "owner";
pub const GUEST: &str = "guest";
pub const DEFAULT_ROLE: &str = "user";

pub const PRESETS: &[Preset] = &[
    Preset {
        id: OWNER,
        name: "Owner",
        description: "The Plex server owner. Can do everything; cannot be changed.",
        permissions: ALL,
    },
    Preset {
        id: "admin",
        name: "Admin",
        description: "Everything the owner can do, including settings and users.",
        permissions: ALL,
    },
    Preset {
        id: "manager",
        name: "Manager",
        description: "Looks after the library and downloads, without settings or user access.",
        permissions: &[
            MetadataEdit,
            SubtitlesAdd,
            CollectionsManage,
            LibrariesManage,
            ArrRequest,
            RequestsAuto,
            RequestsManage,
            ArrManage,
            DownloadsManage,
            IndexersSearch,
            ActivityView,
            DashboardView,
        ],
    },
    Preset {
        id: DEFAULT_ROLE,
        name: "User",
        description: "Watches, keeps their own playlists, requests titles and follows downloads.",
        permissions: &[ArrRequest, ActivityView],
    },
    Preset {
        id: GUEST,
        name: "Guest",
        description: "Can only watch.",
        permissions: &[],
    },
];

pub fn preset(id: &str) -> Option<&'static Preset> {
    PRESETS.iter().find(|p| p.id == id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_round_trip_and_match_serde() {
        for p in ALL {
            assert_eq!(Permission::from_key(p.key()), Some(*p));
            assert_eq!(serde_json::to_value(p).unwrap(), p.key());
        }
        assert_eq!(Permission::from_key("nope"), None);
    }

    #[test]
    fn presets_are_ordered_by_power() {
        assert_eq!(preset(OWNER).unwrap().permissions.len(), ALL.len());
        assert!(preset(GUEST).unwrap().permissions.is_empty());
        assert!(preset(DEFAULT_ROLE).is_some());
    }
}
