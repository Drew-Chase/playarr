//! A small async NNTP client: just what downloading needs (RFC 3977 and the
//! AUTHINFO USER/PASS extension from RFC 4643).
//!
//! Plain TCP or TLS (rustls with the bundled Mozilla roots, so it works in the
//! Alpine image without a CA bundle). `BODY` responses are returned raw,
//! dot-unstuffed, with line endings kept, ready for the yEnc decoder.

use std::sync::{Arc, OnceLock};
use std::time::Duration;

use rustls::ClientConfig;
use rustls::pki_types::ServerName;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufStream};
use tokio::net::TcpStream;
use tokio::time::timeout;

use crate::config::models::NewsServerConfig;

/// Waiting this long for any single reply means the connection is dead.
pub const READ_TIMEOUT: Duration = Duration::from_secs(60);
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
/// Article bodies are a few hundred KiB; anything this big is a broken server.
const MAX_BODY: usize = 64 * 1024 * 1024;

#[derive(Debug, thiserror::Error)]
pub enum NntpError {
    #[error("connection failed: {0}")]
    Io(#[from] std::io::Error),
    #[error("timed out")]
    Timeout,
    #[error("authentication failed: {0}")]
    Auth(String),
    #[error("too many connections: {0}")]
    TooManyConnections(String),
    /// The server turned the connection or account down, not the article.
    #[error("refused: {0}")]
    Refused(String),
    #[error("unexpected reply: {0}")]
    Protocol(String),
}

impl NntpError {
    /// Whether the server rejected our credentials (worth a long back-off,
    /// and worth showing the user as is).
    #[cfg(test)]
    pub fn is_auth(&self) -> bool {
        matches!(self, Self::Auth(_))
    }
}

pub type Result<T> = std::result::Result<T, NntpError>;

trait Io: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Io for T {}

/// One signed-in connection to a news server.
pub struct NntpConnection {
    stream: BufStream<Box<dyn Io>>,
    line: Vec<u8>,
    /// The server can post (200) or not (201); kept for diagnostics.
    pub greeting: String,
}

fn tls_config() -> Arc<ClientConfig> {
    static CONFIG: OnceLock<Arc<ClientConfig>> = OnceLock::new();
    CONFIG
        .get_or_init(|| {
            let mut roots = rustls::RootCertStore::empty();
            roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
            // ring, not aws-lc-rs: the Docker (musl) build only has ring. rustls marks
            // it deprecated for lacking post-quantum key exchange, which news servers
            // don't offer anyway.
            #[allow(deprecated)]
            let provider = rustls::crypto::ring::default_provider();
            let config = ClientConfig::builder_with_provider(Arc::new(provider))
                .with_safe_default_protocol_versions()
                .expect("ring supports the default TLS versions")
                .with_root_certificates(roots)
                .with_no_client_auth();
            Arc::new(config)
        })
        .clone()
}

/// A reply's status code and the rest of its first line.
#[derive(Debug)]
pub struct Reply {
    pub code: u16,
    pub text: String,
}

impl NntpConnection {
    /// Connect, read the greeting and sign in when the server has credentials.
    pub async fn connect(server: &NewsServerConfig) -> Result<Self> {
        let addr = (server.host.as_str(), server.port);
        let tcp = timeout(CONNECT_TIMEOUT, TcpStream::connect(addr))
            .await
            .map_err(|_| NntpError::Timeout)??;
        let _ = tcp.set_nodelay(true);
        let io: Box<dyn Io> = if server.tls {
            let name = ServerName::try_from(server.host.clone())
                .map_err(|e| NntpError::Protocol(format!("invalid host name: {e}")))?;
            let tls = timeout(
                CONNECT_TIMEOUT,
                tokio_rustls::TlsConnector::from(tls_config()).connect(name, tcp),
            )
            .await
            .map_err(|_| NntpError::Timeout)??;
            Box::new(tls)
        } else {
            Box::new(tcp)
        };
        let mut conn = Self {
            stream: BufStream::with_capacity(256 * 1024, 16 * 1024, io),
            line: Vec::with_capacity(1024),
            greeting: String::new(),
        };
        let hello = conn.read_reply().await?;
        match hello.code {
            200 | 201 => conn.greeting = hello.text,
            400 | 502 => return Err(NntpError::TooManyConnections(hello.text)),
            _ => {
                return Err(NntpError::Protocol(format!(
                    "{} {}",
                    hello.code, hello.text
                )));
            }
        }
        if !server.username.is_empty() {
            conn.authenticate(&server.username, &server.password)
                .await?;
        }
        Ok(conn)
    }

    async fn authenticate(&mut self, user: &str, pass: &str) -> Result<()> {
        let reply = self.command(&format!("AUTHINFO USER {user}")).await?;
        let reply = match reply.code {
            281 => return Ok(()),
            381 => self.command(&format!("AUTHINFO PASS {pass}")).await?,
            502 if reply.text.to_ascii_lowercase().contains("connection") => {
                return Err(NntpError::TooManyConnections(reply.text));
            }
            _ => return Err(NntpError::Auth(format!("{} {}", reply.code, reply.text))),
        };
        match reply.code {
            281 => Ok(()),
            // Some providers answer "too many connections" to the password.
            481 | 482 | 502 if reply.text.to_ascii_lowercase().contains("connection") => {
                Err(NntpError::TooManyConnections(reply.text))
            }
            _ => Err(NntpError::Auth(format!("{} {}", reply.code, reply.text))),
        }
    }

    /// Send one command and read its first reply line.
    pub async fn command(&mut self, cmd: &str) -> Result<Reply> {
        self.send(cmd).await?;
        self.stream.flush().await?;
        self.read_reply().await
    }

    async fn send(&mut self, cmd: &str) -> Result<()> {
        self.stream.write_all(cmd.as_bytes()).await?;
        self.stream.write_all(b"\r\n").await?;
        Ok(())
    }

    async fn read_line(&mut self) -> Result<&[u8]> {
        self.line.clear();
        let n = timeout(READ_TIMEOUT, self.stream.read_until(b'\n', &mut self.line))
            .await
            .map_err(|_| NntpError::Timeout)??;
        if n == 0 {
            return Err(NntpError::Io(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                "server closed the connection",
            )));
        }
        Ok(&self.line)
    }

    async fn read_reply(&mut self) -> Result<Reply> {
        let line = self.read_line().await?;
        let text = String::from_utf8_lossy(line).trim_end().to_string();
        let code = text
            .get(..3)
            .and_then(|c| c.parse().ok())
            .ok_or_else(|| NntpError::Protocol(text.clone()))?;
        Ok(Reply {
            code,
            text: text.get(4..).unwrap_or("").to_string(),
        })
    }

    /// Read a multi-line block up to the terminating ".", undoing dot-stuffing.
    async fn read_block(&mut self) -> Result<Vec<u8>> {
        let mut body = Vec::with_capacity(800 * 1024);
        loop {
            let line = self.read_line().await?;
            if line == b".\r\n" || line == b".\n" {
                return Ok(body);
            }
            let line = if line.starts_with(b"..") {
                &line[1..]
            } else {
                line
            };
            if body.len() + line.len() > MAX_BODY {
                return Err(NntpError::Protocol("article body too large".into()));
            }
            body.extend_from_slice(line);
        }
    }

    /// Fetch article bodies by message id, sending up to all of `ids` before
    /// reading the first reply. `None` marks an article the server doesn't
    /// have (430). After an error the connection is unusable; the bodies read
    /// before it come along, so the article it is about is the next one.
    pub async fn bodies(&mut self, ids: &[&str]) -> (Vec<Option<Vec<u8>>>, Option<NntpError>) {
        let mut out = Vec::with_capacity(ids.len());
        let result = self.read_bodies(ids, &mut out).await;
        (out, result.err())
    }

    async fn read_bodies(&mut self, ids: &[&str], out: &mut Vec<Option<Vec<u8>>>) -> Result<()> {
        for id in ids {
            self.send(&format!("BODY {}", bracket(id))).await?;
        }
        self.stream.flush().await?;
        for _ in ids {
            let reply = self.read_reply().await?;
            match reply.code {
                222 => out.push(Some(self.read_block().await?)),
                // No such article (430), no such article number/in group (423),
                // or taken down (451).
                430 | 423 | 451 => out.push(None),
                // Unavailable for now, or the login is gone
                400 | 480..=482 => {
                    return Err(NntpError::Refused(format!("{} {}", reply.code, reply.text)));
                }
                _ => {
                    return Err(NntpError::Protocol(format!(
                        "{} {}",
                        reply.code, reply.text
                    )));
                }
            }
        }
        Ok(())
    }

    /// Select a newsgroup: its estimated article count and the lowest and
    /// highest article numbers.
    pub async fn group(&mut self, name: &str) -> Result<(u64, u64, u64)> {
        let reply = self.command(&format!("GROUP {name}")).await?;
        if reply.code != 211 {
            return Err(NntpError::Protocol(format!(
                "{} {}",
                reply.code, reply.text
            )));
        }
        let mut n = reply
            .text
            .split_whitespace()
            .map(|v| v.parse::<u64>().unwrap_or(0));
        Ok((
            n.next().unwrap_or(0),
            n.next().unwrap_or(0),
            n.next().unwrap_or(0),
        ))
    }

    /// The overview lines (number, subject, from, date, message id,
    /// references, bytes, lines; tab separated) of articles `low..=high` of
    /// the selected group. Empty when it has none in that range.
    pub async fn xover(&mut self, low: u64, high: u64) -> Result<Vec<u8>> {
        let reply = self.command(&format!("XOVER {low}-{high}")).await?;
        match reply.code {
            224 => self.read_block().await,
            420 | 423 => Ok(Vec::new()),
            _ => Err(NntpError::Protocol(format!(
                "{} {}",
                reply.code, reply.text
            ))),
        }
    }

    /// Whether the server has an article, without downloading it.
    pub async fn stat(&mut self, id: &str) -> Result<bool> {
        let reply = self.command(&format!("STAT {}", bracket(id))).await?;
        match reply.code {
            223 => Ok(true),
            430 | 423 | 451 => Ok(false),
            _ => Err(NntpError::Protocol(format!(
                "{} {}",
                reply.code, reply.text
            ))),
        }
    }

    /// A cheap round trip, to check a connection still works.
    pub async fn date(&mut self) -> Result<String> {
        let reply = self.command("DATE").await?;
        if reply.code == 111 {
            Ok(reply.text)
        } else {
            Err(NntpError::Protocol(format!(
                "{} {}",
                reply.code, reply.text
            )))
        }
    }

    pub async fn quit(mut self) {
        let _ = timeout(Duration::from_secs(2), self.command("QUIT")).await;
    }
}

/// Message ids in NZBs come without angle brackets; NNTP wants them.
fn bracket(id: &str) -> String {
    if id.starts_with('<') {
        id.to_string()
    } else {
        format!("<{id}>")
    }
}

#[cfg(test)]
pub mod test_server {
    //! An in-process news server for tests: serves fixed articles by message
    //! id, optionally requires a login, and counts the BODY commands it gets.

    use std::collections::HashMap;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::net::TcpListener;

    pub fn config(port: u16) -> crate::config::models::NewsServerConfig {
        login_config(port, "", "")
    }

    pub fn login_config(
        port: u16,
        user: &str,
        pass: &str,
    ) -> crate::config::models::NewsServerConfig {
        crate::config::models::NewsServerConfig {
            id: format!("srv-{port}"),
            name: format!("test {port}"),
            host: "127.0.0.1".into(),
            port,
            tls: false,
            username: user.into(),
            password: pass.into(),
            connections: 2,
            priority: 0,
            retention_days: 0,
            optional: false,
            enabled: true,
            pipelining: 2,
            quota_gb: 0,
            quota_period: Default::default(),
            quota_reset_day: 1,
        }
    }

    pub struct TestServer {
        pub port: u16,
        pub bodies_served: Arc<AtomicUsize>,
    }

    /// Start a server holding `articles` (message id without brackets → raw
    /// body, unstuffed). With `login`, AUTHINFO must match it.
    pub async fn start(
        articles: HashMap<String, Vec<u8>>,
        login: Option<(&str, &str)>,
    ) -> TestServer {
        start_with_groups(articles, login, HashMap::new()).await
    }

    /// Like `start`, with newsgroups: name → overview lines, the first
    /// field of each being its article number.
    pub async fn start_with_groups(
        articles: HashMap<String, Vec<u8>>,
        login: Option<(&str, &str)>,
        groups: HashMap<String, Vec<String>>,
    ) -> TestServer {
        let groups = Arc::new(groups);
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let articles = Arc::new(articles);
        let login = login.map(|(u, p)| (u.to_string(), p.to_string()));
        let served = Arc::new(AtomicUsize::new(0));
        let counter = served.clone();
        tokio::spawn(async move {
            loop {
                let Ok((sock, _)) = listener.accept().await else {
                    return;
                };
                let articles = articles.clone();
                let groups = groups.clone();
                let login = login.clone();
                let counter = counter.clone();
                tokio::spawn(async move {
                    let (r, mut w) = sock.into_split();
                    let mut r = BufReader::new(r);
                    let _ = w.write_all(b"200 test server ready\r\n").await;
                    let mut authed = login.is_none();
                    let mut user = String::new();
                    let mut current: Option<String> = None;
                    let mut line = String::new();
                    loop {
                        line.clear();
                        if r.read_line(&mut line).await.unwrap_or(0) == 0 {
                            return;
                        }
                        let cmd = line.trim_end();
                        let (verb, arg) = cmd.split_once(' ').unwrap_or((cmd, ""));
                        let reply: Vec<u8> = match verb.to_ascii_uppercase().as_str() {
                            "AUTHINFO" => {
                                let (kind, value) = arg.split_once(' ').unwrap_or((arg, ""));
                                if kind.eq_ignore_ascii_case("USER") {
                                    user = value.to_string();
                                    b"381 password required\r\n".to_vec()
                                } else if login
                                    .as_ref()
                                    .is_some_and(|(u, p)| *u == user && p == value)
                                {
                                    authed = true;
                                    b"281 ok\r\n".to_vec()
                                } else {
                                    b"481 authentication failed\r\n".to_vec()
                                }
                            }
                            _ if !authed => b"480 authentication required\r\n".to_vec(),
                            "DATE" => b"111 20261215120000\r\n".to_vec(),
                            "GROUP" => match groups.get(arg) {
                                None => b"411 no such group\r\n".to_vec(),
                                Some(lines) => {
                                    current = Some(arg.to_string());
                                    let num = |l: &String| {
                                        l.split('\t')
                                            .next()
                                            .and_then(|n| n.parse::<u64>().ok())
                                            .unwrap_or(0)
                                    };
                                    let low = lines.iter().map(num).min().unwrap_or(0);
                                    let high = lines.iter().map(num).max().unwrap_or(0);
                                    format!("211 {} {low} {high} {arg}\r\n", lines.len())
                                        .into_bytes()
                                }
                            },
                            "XOVER" => match current.as_ref().and_then(|g| groups.get(g)) {
                                None => b"412 no group selected\r\n".to_vec(),
                                Some(lines) => {
                                    let (lo, hi) = arg.split_once('-').unwrap_or((arg, arg));
                                    let (lo, hi) = (
                                        lo.parse::<u64>().unwrap_or(0),
                                        hi.parse::<u64>().unwrap_or(u64::MAX),
                                    );
                                    let mut out = b"224 overview follows\r\n".to_vec();
                                    for l in lines {
                                        let n = l
                                            .split('\t')
                                            .next()
                                            .and_then(|n| n.parse::<u64>().ok())
                                            .unwrap_or(0);
                                        if (lo..=hi).contains(&n) {
                                            out.extend_from_slice(l.as_bytes());
                                            out.extend_from_slice(b"\r\n");
                                        }
                                    }
                                    out.extend_from_slice(b".\r\n");
                                    out
                                }
                            },
                            "QUIT" => {
                                let _ = w.write_all(b"205 bye\r\n").await;
                                return;
                            }
                            "STAT" | "BODY" => {
                                let id = arg.trim_start_matches('<').trim_end_matches('>');
                                match articles.get(id) {
                                    // "code-502-x@test" is answered with that code
                                    _ if id.starts_with("code-") => {
                                        counter.fetch_add(1, Ordering::SeqCst);
                                        format!("{} no\r\n", &id[5..8]).into_bytes()
                                    }
                                    None => b"430 no such article\r\n".to_vec(),
                                    Some(_) if verb.eq_ignore_ascii_case("STAT") => {
                                        format!("223 0 <{id}>\r\n").into_bytes()
                                    }
                                    Some(body) => {
                                        counter.fetch_add(1, Ordering::SeqCst);
                                        let mut out = format!("222 0 <{id}>\r\n").into_bytes();
                                        for l in body.split_inclusive(|b| *b == b'\n') {
                                            if l.starts_with(b".") {
                                                out.push(b'.');
                                            }
                                            out.extend_from_slice(l);
                                        }
                                        if !out.ends_with(b"\n") {
                                            out.extend_from_slice(b"\r\n");
                                        }
                                        out.extend_from_slice(b".\r\n");
                                        out
                                    }
                                }
                            }
                            _ => b"500 unknown command\r\n".to_vec(),
                        };
                        if w.write_all(&reply).await.is_err() {
                            return;
                        }
                    }
                });
            }
        });
        TestServer {
            port,
            bodies_served: served,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[tokio::test]
    async fn signs_in_fetches_pipelined_bodies_and_unstuffs_dots() {
        let mut articles = HashMap::new();
        articles.insert(
            "a@x".to_string(),
            b"line one\r\n.starts with a dot\r\n".to_vec(),
        );
        articles.insert("b@x".to_string(), b"second\r\n".to_vec());
        let srv = test_server::start(articles, Some(("me", "secret"))).await;

        let mut conn =
            NntpConnection::connect(&test_server::login_config(srv.port, "me", "secret"))
                .await
                .unwrap();
        let (bodies, error) = conn
            .bodies(&["a@x", "<missing@x>", "code-451@x", "b@x"])
            .await;
        assert!(error.is_none());
        assert_eq!(
            bodies[0].as_deref(),
            Some(&b"line one\r\n.starts with a dot\r\n"[..])
        );
        assert_eq!(bodies[1], None);
        assert_eq!(bodies[2], None, "taken down");
        assert_eq!(bodies[3].as_deref(), Some(&b"second\r\n"[..]));
        assert!(conn.stat("b@x").await.unwrap());
        assert!(!conn.stat("zzz").await.unwrap());
        assert!(conn.date().await.is_ok());
        let (bodies, error) = conn.bodies(&["b@x", "code-502@x"]).await;
        assert_eq!(bodies.len(), 1, "what came before the error is kept");
        assert!(matches!(error, Some(NntpError::Protocol(_))), "{error:?}");
        let (_, error) = conn.bodies(&["code-480@x"]).await;
        assert!(matches!(error, Some(NntpError::Refused(_))), "{error:?}");
        conn.quit().await;
    }

    #[tokio::test]
    async fn wrong_password_is_an_auth_error() {
        let srv = test_server::start(HashMap::new(), Some(("me", "secret"))).await;
        let err = NntpConnection::connect(&test_server::login_config(srv.port, "me", "nope"))
            .await
            .err()
            .unwrap();
        assert!(err.is_auth(), "{err}");
    }

    #[test]
    fn brackets_message_ids_once() {
        assert_eq!(bracket("a@b"), "<a@b>");
        assert_eq!(bracket("<a@b>"), "<a@b>");
    }
}
