//! Picks the audio and subtitle track a viewer wants, from the languages they
//! set in Playarr.
//!
//! Plex remembers the selected tracks of each file per account. Before a file
//! is played, its selection is brought in line with the viewer's languages,
//! unless they picked a track for that file by hand.

use actix_web::{HttpRequest, web};
use rusqlite::OptionalExtension;
use serde::Deserialize;
use serde_json::Value;

use super::client::PlexClient;
use super::stream::{TEXT_SUBTITLES, flag, number};
use crate::http_error::Result;
use crate::users::{Users, current};

/// When to show subtitles.
#[derive(Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    /// Only when picked in the player.
    Manual,
    /// Only tracks for the parts spoken in another language.
    Forced,
    /// When the audio isn't in the subtitles' language.
    Foreign,
    Always,
}

/// The `languages` preference. What isn't set is left to Plex.
#[derive(Deserialize, Default, Debug)]
#[serde(default)]
pub struct Languages {
    /// Two-letter code, such as "en".
    audio: Option<String>,
    subtitles: Option<String>,
    mode: Option<Mode>,
    /// Prefer subtitles for the deaf and hard of hearing.
    sdh: bool,
}

/// Three-letter codes (ISO 639-2, both variants) of the languages to choose from.
const THREE_LETTERS: &[(&str, &str)] = &[
    ("ara", "ar"),
    ("bul", "bg"),
    ("ben", "bn"),
    ("bos", "bs"),
    ("cat", "ca"),
    ("ces", "cs"), ("cze", "cs"),
    ("dan", "da"),
    ("deu", "de"), ("ger", "de"),
    ("ell", "el"), ("gre", "el"),
    ("eng", "en"),
    ("spa", "es"),
    ("est", "et"),
    ("fas", "fa"), ("per", "fa"),
    ("fin", "fi"),
    ("fra", "fr"), ("fre", "fr"),
    ("heb", "he"),
    ("hin", "hi"),
    ("hrv", "hr"),
    ("hun", "hu"),
    ("ind", "id"),
    ("isl", "is"), ("ice", "is"),
    ("ita", "it"),
    ("jpn", "ja"),
    ("kor", "ko"),
    ("lit", "lt"),
    ("lav", "lv"),
    ("mkd", "mk"), ("mac", "mk"),
    ("msa", "ms"), ("may", "ms"),
    ("nld", "nl"), ("dut", "nl"),
    ("nor", "no"), ("nob", "no"),
    ("pol", "pl"),
    ("por", "pt"), ("pob", "pt"),
    ("ron", "ro"), ("rum", "ro"),
    ("rus", "ru"),
    ("slk", "sk"), ("slo", "sk"),
    ("slv", "sl"),
    ("sqi", "sq"), ("alb", "sq"),
    ("srp", "sr"),
    ("swe", "sv"),
    ("tam", "ta"),
    ("tel", "te"),
    ("tha", "th"),
    ("tgl", "tl"), ("fil", "tl"),
    ("tur", "tr"),
    ("ukr", "uk"),
    ("urd", "ur"),
    ("vie", "vi"),
    ("zho", "zh"), ("chi", "zh"),
];

/// Which of a file's tracks the viewer picked by hand.
#[derive(Default, Debug, Clone, Copy)]
struct Picked {
    audio: bool,
    subtitles: bool,
}

fn language(stream: &Value) -> Option<&str> {
    let tag = stream["languageTag"].as_str()?.split('-').next()?;
    // Tracks that were downloaded or uploaded may carry a three-letter tag
    Some(THREE_LETTERS.iter().find(|(three, _)| *three == tag).map_or(tag, |(_, two)| two))
}

fn titled(stream: &Value, words: &[&str]) -> bool {
    ["title", "displayTitle", "extendedDisplayTitle"]
        .iter()
        .filter_map(|k| stream[*k].as_str())
        .any(|t| words.iter().any(|w| t.to_lowercase().contains(w)))
}

fn forced(stream: &Value) -> bool {
    flag(&stream["forced"]) || titled(stream, &["forced"])
}

fn sdh(stream: &Value) -> bool {
    flag(&stream["hearingImpaired"]) || titled(stream, &["sdh"])
}

/// The tracks to change to: the ids of an audio and a subtitle track, with 0
/// for no subtitles. None leaves a track as it is.
fn wanted(streams: &[Value], prefs: &Languages, picked: Picked) -> (Option<u64>, Option<u64>) {
    let of = |kind| streams.iter().filter(move |s| number(&s["streamType"]) == Some(kind));
    let selected = |s: &&Value| flag(&s["selected"]);
    let chosen_audio = of(2).find(selected);

    let audio = prefs
        .audio
        .as_deref()
        .filter(|_| !picked.audio)
        .and_then(|lang| {
            of(2)
                .filter(|s| language(s) == Some(lang))
                // The first of equals, as files list their main track first
                .min_by_key(|s| (titled(s, &["commentary", "descri"]), !flag(&s["selected"]), !flag(&s["default"])))
        });
    let heard = audio.or(chosen_audio).or_else(|| of(2).next()).and_then(language);

    let subtitles = match (prefs.mode, prefs.subtitles.as_deref()) {
        _ if picked.subtitles => None,
        (None, _) => None,
        (Some(Mode::Manual), _) => Some(None),
        (Some(_), None) => None,
        (Some(mode), Some(lang)) => {
            let full = mode == Mode::Always || (mode == Mode::Foreign && heard.is_some_and(|h| h != lang));
            Some(
                of(3)
                    .filter(|s| language(s) == Some(lang) && forced(s) != full)
                    .min_by_key(|s| {
                        (
                            titled(s, &["commentary"]),
                            sdh(s) != prefs.sdh,
                            !flag(&s["selected"]),
                            // Drawn by the player, so the video needs no transcode
                            !s["codec"].as_str().is_some_and(|c| TEXT_SUBTITLES.contains(&c)),
                            !flag(&s["default"]),
                        )
                    }),
            )
        }
    };

    let id = |s: &Value| number(&s["id"]);
    let audio = audio.filter(|s| !flag(&s["selected"])).and_then(id);
    let now = of(3).find(selected).and_then(id).unwrap_or(0);
    let subtitles = subtitles.map(|s| s.and_then(id).unwrap_or(0)).filter(|id| *id != now);
    (audio, subtitles)
}

/// Remember that the viewer picked a track of this file by hand.
pub async fn remember_pick(req: &HttpRequest, part_id: i64, audio: bool, subtitles: bool) -> Result<()> {
    let Some(users) = req.app_data::<web::Data<Users>>() else { return Ok(()) };
    let user_id = current(req).await?.user_id;
    let now = chrono::Utc::now().timestamp();
    users
        .db
        .write(move |c| {
            c.execute(
                "INSERT INTO track_picks (user_id, part_id, audio, subtitles, picked_at) VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(user_id, part_id) DO UPDATE SET audio = audio OR excluded.audio,
                    subtitles = subtitles OR excluded.subtitles, picked_at = excluded.picked_at",
                (user_id, part_id, audio, subtitles, now),
            )
        })
        .await?;
    Ok(())
}

async fn preferences(req: &HttpRequest, part_id: i64) -> Result<Option<(Languages, Picked)>> {
    let Some(users) = req.app_data::<web::Data<Users>>() else { return Ok(None) };
    let user_id = current(req).await?.user_id;
    let (value, picked) = users
        .db
        .read(move |c| {
            let value: Option<String> = c
                .query_row(
                    "SELECT value FROM user_preferences WHERE user_id = ?1 AND key = 'languages'",
                    [user_id],
                    |r| r.get(0),
                )
                .optional()?;
            let picked = c
                .query_row(
                    "SELECT audio, subtitles FROM track_picks WHERE user_id = ?1 AND part_id = ?2",
                    (user_id, part_id),
                    |r| Ok(Picked { audio: r.get(0)?, subtitles: r.get(1)? }),
                )
                .optional()?;
            Ok((value, picked.unwrap_or_default()))
        })
        .await?;
    Ok(value.and_then(|v| serde_json::from_str(&v).ok()).map(|p| (p, picked)))
}

/// Select the tracks the viewer's languages call for, in Plex and in `part`.
/// Playback goes on with the tracks as they are when that fails.
pub async fn apply(req: &HttpRequest, plex: &PlexClient, token: &str, part: &mut Value) {
    let Some(part_id) = number(&part["id"]).and_then(|id| i64::try_from(id).ok()) else { return };
    let (prefs, picked) = match preferences(req, part_id).await {
        Ok(Some(found)) => found,
        Ok(None) => return,
        Err(e) => {
            log::warn!("Could not read the viewer's languages: {e}");
            return;
        }
    };
    let Some(streams) = part["Stream"].as_array_mut() else { return };
    let (audio, subtitles) = wanted(streams, &prefs, picked);
    let query: Vec<(&str, u64)> = audio
        .map(|id| ("audioStreamID", id))
        .into_iter()
        .chain(subtitles.map(|id| ("subtitleStreamID", id)))
        .collect();
    if query.is_empty() {
        return;
    }
    let Ok(request) = plex.put_as_user(&format!("/library/parts/{part_id}"), token) else { return };
    match request.query(&query).send().await {
        Ok(resp) if resp.status().is_success() => {}
        Ok(resp) => return log::warn!("Plex refused to select the viewer's tracks: {}", resp.status()),
        Err(e) => return log::warn!("Could not select the viewer's tracks: {}", e.without_url()),
    }
    for (kind, id) in [(2, audio), (3, subtitles)] {
        let Some(id) = id else { continue };
        for s in streams.iter_mut().filter(|s| number(&s["streamType"]) == Some(kind)) {
            s["selected"] = Value::Bool(number(&s["id"]) == Some(id));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn file() -> Vec<Value> {
        let audio = |id: u64, tag: &str, title: &str, selected: bool| json!({ "id": id, "streamType": 2, "languageTag": tag, "title": title, "selected": selected });
        let sub = |id: u64, tag: &str, codec: &str, title: &str| json!({ "id": id, "streamType": 3, "languageTag": tag, "codec": codec, "title": title });
        vec![
            audio(1, "ja", "", true),
            audio(2, "en-US", "Commentary", false),
            audio(3, "en-US", "", false),
            sub(10, "en", "pgs", ""),
            sub(11, "en", "srt", "Forced"),
            sub(12, "en", "srt", "SDH"),
            sub(13, "en", "srt", ""),
            sub(14, "fr", "srt", ""),
        ]
    }

    fn prefs(audio: Option<&str>, subtitles: Option<&str>, mode: Option<Mode>) -> Languages {
        Languages { audio: audio.map(Into::into), subtitles: subtitles.map(Into::into), mode, sdh: false }
    }

    #[test]
    fn without_preferences_nothing_changes() {
        assert_eq!(wanted(&file(), &Languages::default(), Picked::default()), (None, None));
        // Nor when the file lacks the language, or has it selected
        assert_eq!(wanted(&file(), &prefs(Some("de"), None, None), Picked::default()), (None, None));
        assert_eq!(wanted(&file(), &prefs(Some("ja"), None, None), Picked::default()), (None, None));
    }

    #[test]
    fn audio_is_the_main_track_in_the_language() {
        assert_eq!(wanted(&file(), &prefs(Some("en"), None, None), Picked::default()).0, Some(3));
    }

    #[test]
    fn subtitles_follow_the_mode() {
        let pick = |audio, mode| wanted(&file(), &prefs(audio, Some("en"), Some(mode)), Picked::default()).1;
        assert_eq!(pick(None, Mode::Always), Some(13));
        assert_eq!(pick(None, Mode::Foreign), Some(13));
        // With English audio only what is spoken in other languages
        assert_eq!(pick(Some("en"), Mode::Foreign), Some(11));
        assert_eq!(pick(None, Mode::Forced), Some(11));
        assert_eq!(pick(None, Mode::Manual), None);
        let mut selected = file();
        selected[7]["selected"] = json!(true);
        let manual = prefs(None, None, Some(Mode::Manual));
        assert_eq!(wanted(&selected, &manual, Picked::default()).1, Some(0));
        let sdh = Languages { sdh: true, ..prefs(None, Some("en"), Some(Mode::Always)) };
        assert_eq!(wanted(&file(), &sdh, Picked::default()).1, Some(12));
        assert_eq!(language(&json!({ "languageTag": "fre" })), Some("fr"));
    }

    #[test]
    fn a_track_picked_by_hand_stays() {
        let all = prefs(Some("en"), Some("en"), Some(Mode::Always));
        assert_eq!(wanted(&file(), &all, Picked { audio: true, subtitles: true }), (None, None));
        assert_eq!(wanted(&file(), &all, Picked { audio: false, subtitles: true }), (Some(3), None));
    }
}
