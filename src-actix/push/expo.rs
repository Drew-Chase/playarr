//! Expo's push service: messages go out in batches of up to 100. Each gets a
//! ticket at once and a receipt some minutes later; either can say the app
//! is gone (`DeviceNotRegistered`), and then its token is dropped.
//!
//! <https://docs.expo.dev/push-notifications/sending-notifications/>

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant};

use log::{debug, warn};
use serde_json::{Value, json};
use tokio::sync::mpsc;

use crate::db::Db;
use crate::users::Users;

/// Where messages are sent.
pub const EXPO_URL: &str = "https://exp.host/--/api/v2/push/send";
/// Most messages in one request.
const BATCH: usize = 100;
/// How long to wait for more messages before sending what is queued.
const GATHER: Duration = Duration::from_millis(250);
/// How long to wait before each new attempt when Expo can't take a batch.
const RETRIES: [Duration; 2] = [Duration::from_secs(5), Duration::from_secs(60)];
/// Receipts are ready after about 15 minutes and kept for a day.
const RECEIPTS_AFTER: Duration = Duration::from_secs(15 * 60);
/// Most receipts asked for at once.
const RECEIPTS_BATCH: usize = 1000;
/// Tickets waiting for a receipt; older ones are forgotten when there are more.
const TICKETS_MAX: usize = 10_000;

/// One message for one device.
pub struct Outgoing {
    pub token: String,
    pub message: Value,
}

/// How Expo answered a request.
enum Answer {
    Taken(Value),
    /// Refused for good, with Expo's error body (JSON, or null).
    Refused(Value),
    /// Unreachable or busy after every attempt.
    Failed,
}

/// Sends what is queued, for as long as the server runs.
pub struct Sender {
    db: Db,
    users: Users,
    http: reqwest::Client,
    send_url: String,
    receipts_url: String,
    inbox: mpsc::UnboundedReceiver<Outgoing>,
    /// Ticket id → the token it went to, and when.
    tickets: HashMap<String, (String, Instant)>,
}

impl Sender {
    pub fn new(db: Db, users: Users, url: &str, inbox: mpsc::UnboundedReceiver<Outgoing>) -> Self {
        let receipts_url = match url.rsplit_once('/') {
            Some((base, _)) => format!("{base}/getReceipts"),
            None => url.to_string(),
        };
        Self {
            db,
            users,
            http: reqwest::Client::builder()
                .timeout(Duration::from_secs(20))
                .redirect(reqwest::redirect::Policy::none())
                .user_agent("playarr")
                .build()
                .unwrap_or_default(),
            send_url: url.to_string(),
            receipts_url,
            inbox,
            tickets: HashMap::new(),
        }
    }

    pub async fn run(mut self) {
        let mut receipts = tokio::time::interval(RECEIPTS_AFTER);
        receipts.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            tokio::select! {
                next = self.inbox.recv() => {
                    let Some(first) = next else { return };
                    let mut batch = vec![first];
                    tokio::time::sleep(GATHER).await;
                    while batch.len() < BATCH {
                        match self.inbox.try_recv() {
                            Ok(m) => batch.push(m),
                            Err(_) => break,
                        }
                    }
                    self.send(batch).await;
                }
                _ = receipts.tick() => self.check_receipts().await,
            }
        }
    }

    /// Post one request, trying again later when Expo is busy or down.
    async fn post(&self, url: &str, body: &Value) -> Answer {
        let mut refused = Value::Null;
        for wait in RETRIES.into_iter().map(Some).chain([None]) {
            let result = self
                .http
                .post(url)
                .header("Accept", "application/json")
                .json(body)
                .send()
                .await;
            let again = match result {
                Ok(r) if r.status().is_success() => {
                    return r.json().await.map_or(Answer::Failed, Answer::Taken);
                }
                Ok(r) => {
                    let status = r.status();
                    let text = r.text().await.unwrap_or_default();
                    // Expo's errors can quote the tokens, which are as good as an address
                    warn!(
                        "Expo's push service answered {status}: {}",
                        hide_tokens(&text).chars().take(300).collect::<String>()
                    );
                    refused = serde_json::from_str(&text).unwrap_or(Value::Null);
                    status.is_server_error() || status.as_u16() == 429
                }
                Err(e) => {
                    warn!("Couldn't reach Expo's push service: {e}");
                    true
                }
            };
            match (again, wait) {
                (true, Some(wait)) => tokio::time::sleep(wait).await,
                (true, None) => return Answer::Failed,
                (false, _) => return Answer::Refused(refused),
            }
        }
        Answer::Failed
    }

    /// Send one batch; drop tokens of apps that are gone.
    pub async fn send(&mut self, batch: Vec<Outgoing>) {
        let mut batches = vec![batch];
        while let Some(batch) = batches.pop() {
            let body = Value::Array(batch.iter().map(|m| m.message.clone()).collect());
            match self.post(&self.send_url.clone(), &body).await {
                Answer::Taken(answer) => self.take_tickets(batch, &answer).await,
                // Tokens of more than one Expo project (a fork's build next to
                // the official one, or the phone and TV apps) can't share a
                // request: Expo says which go together, and each group is sent
                // on its own.
                Answer::Refused(error) => match by_project(&error, batch) {
                    Ok(groups) => batches.extend(groups),
                    Err(count) => warn!("Expo refused {count} push(es)"),
                },
                Answer::Failed => {}
            }
        }
    }

    async fn take_tickets(&mut self, batch: Vec<Outgoing>, answer: &Value) {
        let tickets = answer["data"].as_array().cloned().unwrap_or_default();
        let mut dead = Vec::new();
        for (sent, ticket) in batch.into_iter().zip(tickets) {
            match ticket["status"].as_str() {
                Some("ok") => {
                    if let Some(id) = ticket["id"].as_str() {
                        if self.tickets.len() >= TICKETS_MAX {
                            self.tickets.clear();
                        }
                        self.tickets
                            .insert(id.to_string(), (sent.token, Instant::now()));
                    }
                }
                _ if gone(&ticket) => dead.push(sent.token),
                _ => debug!(
                    "Expo didn't take a push: {}",
                    hide_tokens(ticket["message"].as_str().unwrap_or_default())
                ),
            }
        }
        self.forget(dead).await;
    }

    /// Read the receipts that are due.
    pub async fn check_receipts(&mut self) {
        self.check_receipts_older_than(RECEIPTS_AFTER).await;
    }

    pub async fn check_receipts_older_than(&mut self, age: Duration) {
        let due: Vec<String> = self
            .tickets
            .iter()
            .filter(|(_, (_, at))| at.elapsed() >= age)
            .map(|(id, _)| id.clone())
            .take(RECEIPTS_BATCH)
            .collect();
        if due.is_empty() {
            return;
        }
        let Answer::Taken(answer) = self
            .post(&self.receipts_url.clone(), &json!({ "ids": due }))
            .await
        else {
            return;
        };
        let mut dead = Vec::new();
        for id in due {
            let Some((token, _)) = self.tickets.remove(&id) else {
                continue;
            };
            if gone(&answer["data"][&id]) {
                dead.push(token);
            }
        }
        self.forget(dead).await;
    }

    async fn forget(&self, tokens: Vec<String>) {
        if tokens.is_empty() {
            return;
        }
        let count = tokens.len();
        let removed = self
            .db
            .write(move |c| {
                let tx = c.transaction()?;
                for token in tokens {
                    tx.execute("DELETE FROM push_tokens WHERE token = ?1", [token])?;
                }
                tx.commit()
            })
            .await;
        match removed {
            Ok(()) => {
                debug!("Dropped {count} push token(s) of apps that are gone");
                let _ = super::refresh_wanted(&self.db, &self.users).await;
            }
            Err(e) => warn!("Couldn't drop push tokens: {e}"),
        }
    }
}

/// Whether a ticket or receipt says the app can't get pushes anymore.
fn gone(answer: &Value) -> bool {
    answer["status"].as_str() == Some("error")
        && answer["details"]["error"].as_str() == Some("DeviceNotRegistered")
}

/// A batch Expo refused because its tokens belong to several Expo projects
/// (`PUSH_TOO_MANY_EXPERIENCE_IDS`), split by project. Any other refusal, or
/// one that wouldn't split, gives back how many messages are lost.
fn by_project(
    error: &Value,
    batch: Vec<Outgoing>,
) -> std::result::Result<Vec<Vec<Outgoing>>, usize> {
    let count = batch.len();
    let details = error["errors"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|e| e["code"].as_str() == Some("PUSH_TOO_MANY_EXPERIENCE_IDS"))
        .and_then(|e| e["details"].as_object());
    let Some(details) = details else {
        return Err(count);
    };
    let mut project_of: HashMap<&str, usize> = HashMap::new();
    for (i, tokens) in details.values().enumerate() {
        for token in tokens
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            project_of.insert(token, i);
        }
    }
    let mut groups: HashMap<usize, Vec<Outgoing>> = HashMap::new();
    let mut seen = HashSet::new();
    for m in batch {
        // Tokens Expo didn't list go together
        let group = project_of
            .get(m.token.as_str())
            .copied()
            .unwrap_or(usize::MAX);
        seen.insert(group);
        groups.entry(group).or_default().push(m);
    }
    // Each group must be smaller than the batch, or this would never end
    if seen.len() < 2 {
        return Err(count);
    }
    Ok(groups.into_values().collect())
}

/// Text with the Expo push tokens in it cut short, for the log.
pub(super) fn hide_tokens(text: &str) -> String {
    const PREFIXES: [&str; 2] = ["ExponentPushToken[", "ExpoPushToken["];
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some((at, len)) = PREFIXES
        .iter()
        .filter_map(|p| rest.find(p).map(|i| (i, p.len())))
        .min()
    {
        out.push_str(&rest[..at + len]);
        out.push('…');
        rest = &rest[at + len..];
        rest = rest.find(']').map_or("", |end| &rest[end..]);
    }
    out.push_str(rest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn outgoing(token: &str) -> Outgoing {
        Outgoing {
            token: token.into(),
            message: json!({ "to": token }),
        }
    }

    #[test]
    fn tokens_are_kept_out_of_the_log() {
        assert_eq!(
            hide_tokens(r#""ExponentPushToken[abc]" is not registered, nor ExpoPushToken[x-y]"#),
            r#""ExponentPushToken[…]" is not registered, nor ExpoPushToken[…]"#
        );
        assert_eq!(hide_tokens("ExponentPushToken[cut"), "ExponentPushToken[…");
        assert_eq!(hide_tokens("nothing here"), "nothing here");
    }

    #[test]
    fn batches_of_several_projects_are_split() {
        let error = json!({ "errors": [{ "code": "PUSH_TOO_MANY_EXPERIENCE_IDS", "details": {
            "@me/phone": ["ExponentPushToken[a]", "ExponentPushToken[b]"],
            "@me/tv": ["ExponentPushToken[c]"]
        } }] });
        let batch = vec![
            outgoing("ExponentPushToken[a]"),
            outgoing("ExponentPushToken[c]"),
            outgoing("ExponentPushToken[b]"),
        ];
        let mut sizes: Vec<usize> = by_project(&error, batch)
            .ok()
            .unwrap()
            .iter()
            .map(Vec::len)
            .collect();
        sizes.sort_unstable();
        assert_eq!(sizes, [1, 2]);

        // One project only, or another error: nothing to split
        let one = json!({ "errors": [{ "code": "PUSH_TOO_MANY_EXPERIENCE_IDS", "details": {
            "@me/phone": ["ExponentPushToken[a]"]
        } }] });
        assert_eq!(
            by_project(&one, vec![outgoing("ExponentPushToken[a]")]).err(),
            Some(1)
        );
        assert_eq!(
            by_project(
                &json!({ "errors": [{ "code": "VALIDATION_ERROR" }] }),
                vec![outgoing("x")]
            )
            .err(),
            Some(1)
        );
    }
}
