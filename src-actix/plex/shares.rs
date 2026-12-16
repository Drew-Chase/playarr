//! Who the Plex server is shared with: invite people, choose the libraries
//! they see and stop sharing. Runs against plex.tv with the owner's token, so
//! every route needs `users.manage`.

use std::collections::BTreeMap;

use actix_web::{HttpRequest, HttpResponse, delete, get, post, put, web};
use log::warn;
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};

use super::client::PlexClient;
use crate::http_error::{Error, Result};
use crate::users::endpoints::{run_sync, xml_attrs};
use crate::users::{Permission, Users, require};

type Attrs = BTreeMap<String, String>;

/// Every `<tag …>` in `xml` with its attributes and the XML inside it.
fn elements<'a>(xml: &'a str, tag: &str) -> Vec<(Attrs, &'a str)> {
    let close = format!("</{tag}>");
    xml.split(&format!("<{tag} "))
        .skip(1)
        .map(|chunk| {
            let end = chunk.find('>').unwrap_or(chunk.len());
            let head = &chunk[..end];
            let body = if head.ends_with('/') {
                ""
            } else {
                chunk[end..].split(close.as_str()).next().unwrap_or("")
            };
            (xml_attrs(head), body)
        })
        .collect()
}

fn number(a: &Attrs, key: &str) -> Option<i64> {
    a.get(key)?.parse().ok()
}

fn text(a: &Attrs, key: &str) -> Option<String> {
    a.get(key).filter(|v| !v.is_empty()).cloned()
}

fn yes(a: &Attrs, key: &str) -> bool {
    matches!(a.get(key).map(String::as_str), Some("1" | "true"))
}

async fn machine_id(plex: &PlexClient) -> Result<String> {
    plex.get_server_machine_id().await.ok_or_else(|| {
        Error::ServiceUnavailable("Could not read the Plex server's identifier".into())
    })
}

/// Send a request to plex.tv as the owner and return the answer's text.
async fn plex_tv(
    plex: &PlexClient,
    method: Method,
    path: &str,
    query: &[(&str, &str)],
    body: Option<Value>,
) -> Result<String> {
    let token = plex.token();
    if token.is_empty() {
        return Err(Error::ServiceUnavailable("Plex is not set up".into()));
    }
    let mut request = plex
        .plex_tv_request(method, path)
        .header("X-Plex-Token", token)
        .header("Accept", "application/xml")
        .query(query);
    if let Some(body) = body {
        request = request.json(&body);
    }
    let resp = request
        .send()
        .await
        .map_err(|e| Error::UpstreamError(format!("Could not reach plex.tv: {}", e.without_url())))?;
    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    if status.is_success() {
        return Ok(text);
    }
    // plex.tv says what is wrong in `<error>` or a `status`/`message` attribute
    let reason = text
        .split_once("<error>")
        .and_then(|(_, rest)| rest.split_once("</error>"))
        .map(|(reason, _)| reason.trim().to_string())
        .or_else(|| {
            let start = text.find("<Response")?;
            xml_attrs(text[start..].split('>').next()?).remove("status")
        })
        .filter(|r| !r.is_empty())
        .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
    Err(match status.as_u16() {
        400 | 404 | 409 | 422 => Error::BadRequest(format!("plex.tv refused: {reason}")),
        // Not our session: a 401 here must not look like the user is signed out
        _ => Error::UpstreamError(format!("plex.tv refused: {reason}")),
    })
}

/// The server's libraries with the ids plex.tv knows them by.
async fn libraries(plex: &PlexClient, machine: &str) -> Result<Vec<Value>> {
    let xml = plex_tv(plex, Method::GET, &format!("/api/servers/{machine}"), &[], None).await?;
    Ok(elements(&xml, "Section")
        .iter()
        .filter_map(|(s, _)| {
            Some(json!({
                "id": number(s, "id")?,
                "key": s.get("key"),
                "title": s.get("title"),
                "type": s.get("type"),
            }))
        })
        .collect())
}

/* Restrictions ─────────────────────────────────────────────────────────── */

/// What one kind of library (movies or TV) shows someone, as plex.tv keeps it
/// in a friend's `filterMovies` / `filterTelevision`. Empty lists mean no limit.
#[derive(Deserialize, serde::Serialize, Default, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase", default)]
struct Restriction {
    /// Only titles with one of these labels.
    allowed_labels: Vec<String>,
    /// Never titles with one of these labels.
    excluded_labels: Vec<String>,
    /// Only titles with one of these content ratings.
    allowed_ratings: Vec<String>,
    /// Never titles with one of these content ratings.
    excluded_ratings: Vec<String>,
}

#[derive(Deserialize, serde::Serialize, Default, Debug, PartialEq, Clone)]
#[serde(default)]
struct Restrictions {
    movies: Restriction,
    television: Restriction,
}

/// plex.tv's `contentRating=G%2CPG|label!=Horror` into lists.
fn parse_filter(filter: &str) -> Restriction {
    let mut r = Restriction::default();
    for part in filter.split('|') {
        let Some((key, values)) = part.split_once('=') else { continue };
        let values: Vec<String> = values
            .replace("%2C", ",")
            .replace("%2c", ",")
            .split(',')
            .map(|v| v.replace("%20", " ").trim().to_string())
            .filter(|v| !v.is_empty())
            .collect();
        match key {
            "label" => r.allowed_labels.extend(values),
            "label!" => r.excluded_labels.extend(values),
            "contentRating" => r.allowed_ratings.extend(values),
            "contentRating!" => r.excluded_ratings.extend(values),
            _ => {}
        }
    }
    r
}

/// Lists back into plex.tv's filter string, refusing values that would break it.
fn filter_string(r: &Restriction) -> Result<String> {
    let mut parts = Vec::new();
    for (key, values) in [
        ("contentRating", &r.allowed_ratings),
        ("contentRating!", &r.excluded_ratings),
        ("label", &r.allowed_labels),
        ("label!", &r.excluded_labels),
    ] {
        if values.is_empty() {
            continue;
        }
        if values.len() > 50 {
            return Err(Error::BadRequest("At most 50 labels or ratings each".into()));
        }
        for v in values {
            let v = v.trim();
            if v.is_empty() || v.chars().count() > 100 || v.chars().any(|c| c.is_control() || "|,=%".contains(c)) {
                return Err(Error::BadRequest(format!("{v:?} can't be a label or rating")));
            }
        }
        let joined: Vec<&str> = values.iter().map(|v| v.trim()).collect();
        // plex.tv cuts a filter at a plain comma and keeps only the first value,
        // so the commas between values go in written out, as it stores them.
        parts.push(format!("{key}={}", joined.join("%2C")));
    }
    Ok(parts.join("|"))
}

/// Each friend's restrictions and whether they may download, by user id.
fn friend_settings(xml: &str) -> BTreeMap<i64, (Restrictions, bool)> {
    elements(xml, "User")
        .iter()
        .filter_map(|(u, _)| {
            let get = |k: &str| u.get(k).map(String::as_str).unwrap_or_default();
            Some((
                number(u, "id")?,
                (
                    Restrictions {
                        movies: parse_filter(get("filterMovies")),
                        television: parse_filter(get("filterTelevision")),
                    },
                    yes(u, "allowSync"),
                ),
            ))
        })
        .collect()
}

fn shares(xml: &str) -> Vec<Value> {
    elements(xml, "SharedServer")
        .iter()
        .filter_map(|(s, body)| {
            // Never pass on `accessToken`, which signs in as that person.
            let shared: Vec<i64> = elements(body, "Section")
                .iter()
                .filter(|(sec, _)| yes(sec, "shared"))
                .filter_map(|(sec, _)| number(sec, "id"))
                .collect();
            Some(json!({
                "id": number(s, "id")?,
                "userId": number(s, "userID"),
                "username": text(s, "username"),
                "email": text(s, "email"),
                "allLibraries": yes(s, "allLibraries"),
                "libraryIds": shared,
            }))
        })
        .collect()
}

fn invites(xml: &str, machine: &str) -> Vec<Value> {
    elements(xml, "Invite")
        .iter()
        .filter(|(i, body)| {
            let servers = elements(body, "Server");
            // Invites to another of the owner's servers are not ours to show.
            yes(i, "server")
                && (servers.is_empty()
                    || servers
                        .iter()
                        .any(|(s, _)| s.get("machineIdentifier").is_none_or(|m| m == machine)))
        })
        .filter_map(|(i, _)| {
            Some(json!({
                // plex.tv uses the email address as the id for people without an account
                "id": text(i, "id").or_else(|| text(i, "email"))?,
                "username": text(i, "username").or_else(|| text(i, "friendlyName")),
                "email": text(i, "email"),
                "thumb": text(i, "thumb"),
                "createdAt": number(i, "createdAt"),
            }))
        })
        .collect()
}

/// People the server is shared with, invites not yet accepted, and the
/// libraries there are to share.
#[get("")]
async fn list(req: HttpRequest, plex: web::Data<PlexClient>) -> Result<HttpResponse> {
    require(&req, Permission::UsersManage).await?;
    let machine = machine_id(&plex).await?;
    let shared_path = format!("/api/servers/{machine}/shared_servers");
    let (libs, shared, pending, friends) = futures_util::future::join4(
        libraries(&plex, &machine),
        plex_tv(&plex, Method::GET, &shared_path, &[], None),
        plex_tv(&plex, Method::GET, "/api/invites/requested", &[], None),
        plex_tv(&plex, Method::GET, "/api/users", &[], None),
    )
    .await;
    // Restrictions only add to the list; without them it still works.
    let friends = friends.map(|x| friend_settings(&x)).unwrap_or_else(|e| {
        warn!("Couldn't read sharing restrictions from plex.tv: {e}");
        BTreeMap::new()
    });
    let mut list = shares(&shared?);
    for share in &mut list {
        if let Some((restrictions, downloads)) = share["userId"].as_i64().and_then(|id| friends.get(&id)) {
            share["restrictions"] = json!(restrictions);
            share["allowDownloads"] = json!(downloads);
        }
    }
    Ok(HttpResponse::Ok().json(json!({
        "libraries": libs?,
        "shares": list,
        "invites": invites(&pending?, &machine),
    })))
}

/// The chosen libraries, checked: plex.tv reads an empty list as every
/// library, so it is never sent.
async fn checked_libraries(plex: &PlexClient, machine: &str, ids: &[i64]) -> Result<Vec<i64>> {
    if ids.is_empty() {
        return Err(Error::BadRequest("Choose at least one library to share".into()));
    }
    let known: Vec<i64> = libraries(plex, machine)
        .await?
        .iter()
        .filter_map(|l| l["id"].as_i64())
        .collect();
    if let Some(id) = ids.iter().find(|id| !known.contains(id)) {
        return Err(Error::BadRequest(format!("There is no library with id {id}")));
    }
    Ok(ids.to_vec())
}

/// Bring Playarr's users list in step after a change; not worth failing over.
async fn resync(users: &Users, plex: &PlexClient) {
    if let Err(e) = run_sync(users, plex).await {
        warn!("User sync after a sharing change failed: {e}");
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InviteBody {
    /// Email address or Plex username.
    invitee: String,
    library_ids: Vec<i64>,
}

/// Invite someone to the server.
#[post("")]
async fn invite(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    users: web::Data<Users>,
    body: web::Json<InviteBody>,
) -> Result<HttpResponse> {
    require(&req, Permission::UsersManage).await?;
    let invitee = body.invitee.trim();
    if invitee.is_empty() || invitee.chars().count() > 200 || invitee.chars().any(char::is_control) {
        return Err(Error::BadRequest("Enter an email address or Plex username".into()));
    }
    let machine = machine_id(&plex).await?;
    let ids = checked_libraries(&plex, &machine, &body.library_ids).await?;
    plex_tv(
        &plex,
        Method::POST,
        &format!("/api/servers/{machine}/shared_servers"),
        &[],
        Some(json!({
            "server_id": machine,
            "shared_server": { "library_section_ids": ids, "invited_email": invitee },
            "sharing_settings": { "allowSync": "0", "allowCameraUpload": "0", "allowChannels": "0" },
        })),
    )
    .await?;
    resync(&users, &plex).await;
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LibrariesBody {
    library_ids: Vec<i64>,
    /// Labels and content ratings they may see; left as is when missing.
    restrictions: Option<Restrictions>,
    /// Whether they may download (Plex's sync); left as is when missing.
    allow_downloads: Option<bool>,
}

/// Change which libraries someone can see, and what in them.
#[put("/{id}")]
async fn update(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<i64>,
    body: web::Json<LibrariesBody>,
) -> Result<HttpResponse> {
    require(&req, Permission::UsersManage).await?;
    let machine = machine_id(&plex).await?;
    let ids = checked_libraries(&plex, &machine, &body.library_ids).await?;
    // Checked before anything changes, so a bad label doesn't leave half a save.
    let filters = body
        .restrictions
        .as_ref()
        .map(|r| Ok::<_, Error>((filter_string(&r.movies)?, filter_string(&r.television)?)))
        .transpose()?;
    let mut shared_server = json!({ "server_id": machine, "shared_server": { "library_section_ids": ids } });
    if let Some(allow) = body.allow_downloads {
        shared_server["sharing_settings"] = json!({ "allowSync": if allow { "1" } else { "0" } });
    }
    plex_tv(
        &plex,
        Method::PUT,
        &format!("/api/servers/{machine}/shared_servers/{path}"),
        &[],
        Some(shared_server),
    )
    .await?;
    if let Some((movies, television)) = filters {
        // Restrictions belong to the friend, not the share: find who it is.
        let xml = plex_tv(&plex, Method::GET, &format!("/api/servers/{machine}/shared_servers"), &[], None).await?;
        let user = shares(&xml)
            .iter()
            .find(|s| s["id"].as_i64() == Some(*path))
            .and_then(|s| s["userId"].as_i64())
            .ok_or_else(|| Error::NotFound("That share is gone".into()))?;
        plex_tv(
            &plex,
            Method::PUT,
            &format!("/api/friends/{user}"),
            &[("filterMovies", movies.as_str()), ("filterTelevision", television.as_str())],
            None,
        )
        .await?;
    }
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

/// Stop sharing the server with someone. They stay a friend on Plex.
#[delete("/{id}")]
async fn remove(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    users: web::Data<Users>,
    path: web::Path<i64>,
) -> Result<HttpResponse> {
    require(&req, Permission::UsersManage).await?;
    let machine = machine_id(&plex).await?;
    plex_tv(
        &plex,
        Method::DELETE,
        &format!("/api/servers/{machine}/shared_servers/{path}"),
        &[],
        None,
    )
    .await?;
    resync(&users, &plex).await;
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

/// Take back an invite that has not been accepted.
#[delete("/invites/{id}")]
async fn cancel_invite(
    req: HttpRequest,
    plex: web::Data<PlexClient>,
    path: web::Path<String>,
) -> Result<HttpResponse> {
    require(&req, Permission::UsersManage).await?;
    let machine = machine_id(&plex).await?;
    let xml = plex_tv(&plex, Method::GET, "/api/invites/requested", &[], None).await?;
    let ours = invites(&xml, &machine);
    if !ours.iter().any(|i| i["id"].as_str() == Some(path.as_str())) {
        return Err(Error::NotFound("That invite is gone".into()));
    }
    let all = elements(&xml, "Invite");
    let found = all
        .iter()
        .map(|(a, _)| a)
        .find(|a| text(a, "id").or_else(|| text(a, "email")).as_deref() == Some(path.as_str()))
        .ok_or_else(|| Error::NotFound("That invite is gone".into()))?;
    let flag = |k| if yes(found, k) { "1" } else { "0" };
    // The id can be an email address
    let id: String = path
        .bytes()
        .map(|b| {
            if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
                char::from(b).to_string()
            } else {
                format!("%{b:02X}")
            }
        })
        .collect();
    plex_tv(
        &plex,
        Method::DELETE,
        &format!("/api/invites/requested/{id}"),
        &[("friend", flag("friend")), ("home", flag("home")), ("server", flag("server"))],
        None,
    )
    .await?;
    Ok(HttpResponse::Ok().json(json!({ "success": true })))
}

pub fn configure(cfg: &mut web::ServiceConfig) {
    cfg.service(
        web::scope("/plex/shares")
            .service(list)
            .service(invite)
            .service(cancel_invite)
            .service(update)
            .service(remove),
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shares_never_carry_access_tokens() {
        let xml = r#"<MediaContainer><SharedServer id="7" userID="42" username="sam" email="sam@example.com" accessToken="secret" allLibraries="0">
            <Section id="101" key="1" title="Movies" type="movie" shared="1"/>
            <Section id="102" key="2" title="TV &amp; more" type="show" shared="0"/>
            </SharedServer><SharedServer id="8" userID="43" username="kim" allLibraries="1"/></MediaContainer>"#;
        let out = shares(xml);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0]["libraryIds"], json!([101]));
        assert_eq!(out[0]["userId"], 42);
        assert_eq!(out[1]["allLibraries"], true);
        assert!(!serde_json::to_string(&out).unwrap().contains("secret"));
    }

    #[test]
    fn restrictions_read_and_write_plex_filters() {
        let r = parse_filter("contentRating=G%2CPG%2CPG-13|label!=Horror,Gore|label=Kids");
        assert_eq!(r.allowed_ratings, ["G", "PG", "PG-13"]);
        assert_eq!(r.excluded_labels, ["Horror", "Gore"]);
        assert_eq!(r.allowed_labels, ["Kids"]);
        assert_eq!(filter_string(&r).unwrap(), "contentRating=G%2CPG%2CPG-13|label=Kids|label!=Horror%2CGore");
        assert_eq!(parse_filter(&filter_string(&r).unwrap()), r);
        assert_eq!(parse_filter(""), Restriction::default());
        assert_eq!(filter_string(&Restriction::default()).unwrap(), "");
        for bad in ["a|b", "a,b", "x=y", " "] {
            let r = Restriction { excluded_labels: vec![bad.into()], ..Default::default() };
            assert!(filter_string(&r).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn friend_settings_come_from_plex_users() {
        let xml = r#"<MediaContainer><User id="42" filterMovies="contentRating=G" filterTelevision="" allowSync="1"/><User id="43"/></MediaContainer>"#;
        let f = friend_settings(xml);
        assert_eq!(f[&42].0.movies.allowed_ratings, ["G"]);
        assert!(f[&42].1);
        assert!(!f[&43].1);
    }

    #[test]
    fn only_invites_to_this_server_are_listed() {
        let xml = r#"<MediaContainer>
            <Invite id="1" email="a@example.com" server="1" friend="1" home="0"><Server machineIdentifier="here"/></Invite>
            <Invite id="2" email="b@example.com" server="1" friend="1" home="0"><Server machineIdentifier="elsewhere"/></Invite>
            <Invite id="3" email="c@example.com" server="0" friend="1" home="0"/>
            <Invite id="" email="new@example.com" server="1" friend="1" home="0"/></MediaContainer>"#;
        let ids: Vec<_> = invites(xml, "here").iter().map(|i| i["id"].clone()).collect();
        assert_eq!(ids, vec![json!("1"), json!("new@example.com")]);
    }
}
