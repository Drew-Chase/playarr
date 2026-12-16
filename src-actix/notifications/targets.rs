//! The services messages go to, and the form each wants them in.

use std::time::Duration;

use lettre::message::{Mailbox, header::ContentType};
use lettre::transport::smtp::authentication::Credentials;
use lettre::{AsyncSmtpTransport, AsyncTransport, Message, Tokio1Executor};
use reqwest::{Client, RequestBuilder, Url};
use serde_json::{Value, json};

use super::{Event, Level};
use crate::config::models::{NotificationTarget, NotifyService, SmtpSecurity};

/// Why a message didn't arrive. Never holds an address or a token.
#[derive(Debug)]
pub struct Failure {
    pub message: String,
    /// Trying again later may help.
    pub temporary: bool,
}

fn refused(message: impl Into<String>) -> Failure {
    Failure {
        message: message.into(),
        temporary: false,
    }
}

type Sent = Result<(), Failure>;

pub async fn send(http: &Client, target: &NotificationTarget, event: &Event) -> Sent {
    if target.service == NotifyService::Email {
        return email(target, event).await;
    }
    let request = request(http, target, event)?;
    let response = request.send().await.map_err(|e| Failure {
        message: if e.is_timeout() {
            "It didn't answer in time".into()
        } else {
            // The address can be a secret
            format!("Couldn't reach it: {}", root_cause(&e.without_url()))
        },
        temporary: true,
    })?;
    let status = response.status();
    if status.is_success() {
        return Ok(());
    }
    let body = response.text().await.unwrap_or_default();
    Err(Failure {
        message: match explanation(&body) {
            Some(why) => format!("It answered {}: {why}", status.as_u16()),
            None => format!("It answered {status}"),
        },
        temporary: status.is_server_error() || status.as_u16() == 429,
    })
}

/// "error sending request" alone helps nobody; its innermost cause does.
fn root_cause(e: &dyn std::error::Error) -> String {
    let mut e = e;
    while let Some(inner) = e.source() {
        e = inner;
    }
    e.to_string()
}

/// The service's own words about what is wrong.
fn explanation(body: &str) -> Option<String> {
    let text = match serde_json::from_str::<Value>(body) {
        Ok(v) => ["description", "message", "errorDescription", "error"]
            .iter()
            .find_map(|k| v[*k].as_str().map(str::to_string))?,
        // Slack answers in plain words
        Err(_) => body.trim().to_string(),
    };
    (!text.is_empty() && !text.starts_with('<')).then(|| text.chars().take(200).collect())
}

/// The address with `path` added to it.
fn under(base: &str, path: &str) -> Result<Url, Failure> {
    address(&format!("{}/{path}", base.trim().trim_end_matches('/')))
}

fn address(url: &str) -> Result<Url, Failure> {
    Url::parse(url.trim())
        .ok()
        .filter(|u| matches!(u.scheme(), "http" | "https"))
        .ok_or_else(|| refused("The address must start with http:// or https://"))
}

fn limited(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    text.chars().take(max - 1).chain(['…']).collect()
}

fn request(http: &Client, t: &NotificationTarget, e: &Event) -> Result<RequestBuilder, Failure> {
    let plain = if e.message.is_empty() {
        e.title.clone()
    } else {
        format!("{}\n{}", e.title, e.message)
    };
    Ok(match t.service {
        NotifyService::Discord => http.post(address(&t.url)?).json(&discord(e)),
        NotifyService::Slack => http.post(address(&t.url)?).json(&slack(e)),
        NotifyService::Telegram => {
            let base = if t.url.trim().is_empty() {
                "https://api.telegram.org"
            } else {
                &t.url
            };
            http.post(under(base, &format!("bot{}/sendMessage", t.secret))?)
                .json(&json!({ "chat_id": t.recipient.trim(), "text": limited(&plain, 4000) }))
        }
        NotifyService::Ntfy => {
            let base = if t.url.trim().is_empty() {
                "https://ntfy.sh"
            } else {
                &t.url
            };
            let mut body = json!({
                "topic": t.recipient.trim(),
                "title": e.title,
                "message": if e.message.is_empty() { &e.title } else { &e.message },
                "priority": if e.level == Level::Bad { 4 } else { 3 },
                "tags": [match e.level { Level::Good => "white_check_mark", Level::Bad => "warning", Level::Info => "information_source" }],
            });
            if let Some(link) = &e.link {
                body["click"] = json!(link);
            }
            let request = http.post(under(base, "")?).json(&body);
            if t.secret.is_empty() {
                request
            } else {
                request.bearer_auth(&t.secret)
            }
        }
        NotifyService::Gotify => http
            .post(under(&t.url, "message")?)
            .header("X-Gotify-Key", &t.secret)
            .json(&json!({
                "title": e.title,
                "message": if e.message.is_empty() { &e.title } else { &e.message },
                "priority": if e.level == Level::Bad { 8 } else { 5 },
            })),
        NotifyService::Webhook => {
            let request = http.post(address(&t.url)?).json(&json!({
                "event": e.kind.key(),
                "title": e.title,
                "message": e.message,
                "level": e.level,
                "timestamp": e.at,
                "image": e.image,
                "link": e.link,
                "data": e.data,
            }));
            if t.secret.is_empty() {
                request
            } else {
                request.header("Authorization", &t.secret)
            }
        }
        NotifyService::Email => return Err(refused("Email isn't sent over HTTP")),
    })
}

fn discord(e: &Event) -> Value {
    // Titles are media names: keep their stars and underscores as they are
    let plain = |s: &str, max| {
        let mut out = String::new();
        for c in limited(s, max).chars() {
            if "\\*_~`|>[]#".contains(c) {
                out.push('\\');
            }
            out.push(c);
        }
        out
    };
    let mut embed = json!({
        "title": plain(&e.title, 120),
        "description": plain(&e.message, 1500),
        "color": match e.level { Level::Good => 0x1c_e783, Level::Bad => 0xf3_1260, Level::Info => 0x33_8ced },
        "timestamp": chrono::DateTime::from_timestamp(e.at, 0).unwrap_or_default().to_rfc3339(),
    });
    if let Some(image) = &e.image {
        embed["thumbnail"] = json!({ "url": image });
    }
    if let Some(link) = &e.link {
        embed["url"] = json!(link);
    }
    // Nobody is pinged by a title with an @ in it
    json!({ "username": "Playarr", "embeds": [embed], "allowed_mentions": { "parse": [] } })
}

fn slack(e: &Event) -> Value {
    let plain = |s: &str, max| {
        limited(s, max)
            .replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;")
    };
    let (title, message) = (plain(&e.title, 200), plain(&e.message, 2500));
    let title = match &e.link {
        Some(link) => format!("<{link}|{title}>"),
        None => title,
    };
    json!({ "text": format!("*{title}*\n{message}").trim_end() })
}

async fn email(t: &NotificationTarget, e: &Event) -> Sent {
    let mailbox = |text: &str, what: &str| {
        text.trim()
            .parse::<Mailbox>()
            .map_err(|_| refused(format!("{what} isn't an email address: {}", text.trim())))
    };
    let mut message = Message::builder()
        .from(mailbox(&t.sender, "The sender")?)
        // A line break would end the header
        .subject(e.title.replace(['\r', '\n'], " "))
        .header(ContentType::TEXT_PLAIN);
    let mut any = false;
    for to in t
        .recipient
        .split([',', ';'])
        .filter(|s| !s.trim().is_empty())
    {
        // Recipients don't see each other
        message = message.bcc(mailbox(to, "A recipient")?);
        any = true;
    }
    if !any {
        return Err(refused("Nobody to send it to"));
    }
    let text = [e.message.as_str(), e.link.as_deref().unwrap_or_default()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");
    let message = message
        .body(format!("{text}\n\n-- \nPlayarr\n"))
        .map_err(|e| refused(e.to_string()))?;

    let host = t.url.trim();
    let wrong = |e: lettre::transport::smtp::Error| refused(format!("The server's name: {e}"));
    type Smtp = AsyncSmtpTransport<Tokio1Executor>;
    let mut server = match t.security {
        SmtpSecurity::Tls => Smtp::relay(host).map_err(wrong)?,
        SmtpSecurity::Starttls => Smtp::starttls_relay(host).map_err(wrong)?,
        SmtpSecurity::None => Smtp::builder_dangerous(host),
    };
    if t.port != 0 {
        server = server.port(t.port);
    }
    if !t.username.is_empty() {
        server = server.credentials(Credentials::new(t.username.clone(), t.secret.clone()));
    }
    let server = server.timeout(Some(Duration::from_secs(20))).build();
    server.send(message).await.map(|_| ()).map_err(|e| Failure {
        temporary: !e.is_permanent() && !e.is_client(),
        message: format!("The mail server: {}", root_cause(&e)),
    })
}

#[cfg(test)]
mod tests {
    use super::super::Kind;
    use super::*;
    use wiremock::matchers::{body_partial_json, header, method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn event() -> Event {
        Event::new(
            Kind::DownloadFailed,
            "Download failed",
            "A_Movie <b> & @everyone",
        )
        .poster(Some("/p.jpg"))
        .data(json!({ "name": "A_Movie" }))
    }

    fn target(service: NotifyService, url: &str) -> NotificationTarget {
        NotificationTarget {
            service,
            url: url.into(),
            secret: "SECRET".into(),
            recipient: "here".into(),
            ..Default::default()
        }
    }

    #[actix_web::test]
    async fn every_service_gets_its_own_form() {
        use NotifyService::*;
        let server = MockServer::start().await;
        let uri = server.uri();
        let cases = [
            ("/discord", None, json!({ "allowed_mentions": { "parse": [] }, "embeds": [{ "title": "Download failed", "thumbnail": { "url": "https://image.tmdb.org/t/p/w300/p.jpg" } }] })),
            ("/slack", None, json!({ "text": "*Download failed*\nA_Movie &lt;b&gt; &amp; @everyone" })),
            ("/botSECRET/sendMessage", None, json!({ "chat_id": "here", "text": "Download failed\nA_Movie <b> & @everyone" })),
            ("/", Some(("Authorization", "Bearer SECRET")), json!({ "topic": "here", "priority": 4 })),
            ("/message", Some(("X-Gotify-Key", "SECRET")), json!({ "priority": 8 })),
            ("/hook", Some(("Authorization", "SECRET")), json!({ "event": "download.failed", "level": "bad", "data": { "name": "A_Movie" } })),
        ];
        for (p, auth, body) in cases {
            let mut mock = Mock::given(method("POST")).and(path(p)).and(body_partial_json(body));
            if let Some((name, value)) = auth {
                mock = mock.and(header(name, value));
            }
            mock.respond_with(ResponseTemplate::new(200)).expect(1).mount(&server).await;
        }
        assert_eq!(discord(&event())["embeds"][0]["description"], "A\\_Movie <b\\> & @everyone");
        let http = Client::new();
        for (service, url) in [
            (Discord, "/discord"),
            (Slack, "/slack"),
            (Telegram, ""),
            (Ntfy, ""),
            (Gotify, "/"),
            (Webhook, "/hook"),
        ] {
            send(&http, &target(service, &format!("{uri}{url}")), &event())
                .await
                .unwrap_or_else(|e| panic!("{service:?}: {}", e.message));
        }
        server.verify().await;
    }

    #[actix_web::test]
    async fn failures_say_why_without_the_secret() {
        let server = MockServer::start().await;
        Mock::given(path("/botSECRET/sendMessage"))
            .respond_with(ResponseTemplate::new(400).set_body_json(
                json!({ "ok": false, "description": "Bad Request: chat not found" }),
            ))
            .mount(&server)
            .await;
        Mock::given(path("/hook"))
            .respond_with(ResponseTemplate::new(503).set_body_string("<html>"))
            .mount(&server)
            .await;
        let http = Client::new();
        let fail = async |service, url: String| {
            send(&http, &target(service, &url), &event())
                .await
                .unwrap_err()
        };
        let e = fail(NotifyService::Telegram, server.uri()).await;
        assert_eq!(
            (e.message.as_str(), e.temporary),
            ("It answered 400: Bad Request: chat not found", false)
        );
        let e = fail(NotifyService::Webhook, format!("{}/hook", server.uri())).await;
        assert!(e.temporary && !e.message.contains("html"), "{e:?}");
        let e = fail(NotifyService::Telegram, "http://127.0.0.1:1".into()).await;
        assert!(e.temporary && !e.message.contains("SECRET"), "{e:?}");
        let e = fail(NotifyService::Webhook, "file:///etc/passwd".into()).await;
        assert!(!e.temporary, "{e:?}");
    }

    /// A mail server that takes one message.
    async fn mail_server() -> (u16, tokio::task::JoinHandle<String>) {
        use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let task = tokio::spawn(async move {
            let (socket, _) = listener.accept().await.unwrap();
            let mut socket = BufReader::new(socket);
            let mut seen = String::new();
            socket.write_all(b"220 hi\r\n").await.unwrap();
            let mut in_data = false;
            loop {
                let mut line = String::new();
                if socket.read_line(&mut line).await.unwrap_or(0) == 0 {
                    return seen;
                }
                seen.push_str(&line);
                let answer: &[u8] = match line.trim_end() {
                    "." => {
                        in_data = false;
                        b"250 ok\r\n"
                    }
                    _ if in_data => continue,
                    "DATA" => {
                        in_data = true;
                        b"354 go\r\n"
                    }
                    "QUIT" => return seen,
                    l if l.starts_with("EHLO") => b"250-me\r\n250 AUTH PLAIN\r\n",
                    _ => b"250 ok\r\n",
                };
                let answer = if line.starts_with("AUTH") {
                    b"235 ok\r\n"
                } else {
                    answer
                };
                socket.write_all(answer).await.unwrap();
            }
        });
        (port, task)
    }

    #[actix_web::test]
    async fn email_reaches_every_recipient() {
        let (port, server) = mail_server().await;
        let t = NotificationTarget {
            port,
            security: SmtpSecurity::None,
            username: "me".into(),
            sender: "Playarr <playarr@example.com>".into(),
            recipient: "a@example.com, b@example.com".into(),
            ..target(NotifyService::Email, "127.0.0.1")
        };
        email(&t, &event()).await.unwrap();
        let seen = server.await.unwrap();
        for part in [
            "RCPT TO:<a@example.com>",
            "RCPT TO:<b@example.com>",
            "Subject: Download failed",
            "A_Movie <b>",
            "AUTH PLAIN",
        ] {
            assert!(seen.contains(part), "{part} in {seen}");
        }
        assert!(!seen.contains("Bcc"), "{seen}");
        let bad = email(
            &NotificationTarget {
                recipient: "nobody".into(),
                ..t
            },
            &event(),
        )
        .await
        .unwrap_err();
        assert_eq!(bad.message, "A recipient isn't an email address: nobody");
    }
}
