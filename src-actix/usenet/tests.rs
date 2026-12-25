//! End-to-end tests of the downloader against in-process news servers.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use super::Usenet;
use super::nntp::test_server;
use super::queue::{HistoryItem, JobStatus, NewJob};
use super::{nzb, yenc};
use crate::config::models::{AppConfig, NewsServerConfig, UsenetConfig};
use crate::db::Db;

pub struct Harness {
    pub usenet: Usenet,
    pub base: PathBuf,
}

impl Drop for Harness {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.base);
    }
}

pub async fn harness(
    servers: Vec<NewsServerConfig>,
    tweak: impl FnOnce(&mut UsenetConfig),
) -> Harness {
    let base = std::env::temp_dir().join(format!("playarr-usenet-{}", uuid::Uuid::new_v4()));
    let mut usenet_cfg = UsenetConfig {
        enabled: true,
        servers,
        complete_dir: base.join("complete").to_string_lossy().into(),
        incomplete_dir: base.join("incomplete").to_string_lossy().into(),
        ..Default::default()
    };
    // Tests run without par2/7z unless a test sets them up, and expect the
    // names they post.
    usenet_cfg.post.deobfuscate = false;
    usenet_cfg.post.check_availability = false;
    tweak(&mut usenet_cfg);
    let config = Arc::new(RwLock::new(AppConfig {
        usenet: usenet_cfg,
        ..Default::default()
    }));
    let usenet = Usenet::new(config, Db::open_temporary().unwrap());
    usenet.start().await.unwrap();
    Harness { usenet, base }
}

/// Split `data` into yEnc articles of `part` bytes named `prefix-N@test`.
pub fn articles(name: &str, data: &[u8], part: usize, prefix: &str) -> Vec<(String, Vec<u8>)> {
    data.chunks(part)
        .enumerate()
        .map(|(i, chunk)| {
            let body = yenc::encode_part(
                chunk,
                name,
                data.len() as u64,
                Some((i as u32 + 1, (i * part) as u64)),
            );
            (format!("{prefix}-{}@test", i + 1), body)
        })
        .collect()
}

/// Wait for the job to reach the history.
pub async fn wait_finished(usenet: &Usenet, id: &str, secs: u64) -> HistoryItem {
    for _ in 0..secs * 10 {
        let (items, _) = usenet.history(None, None, false, 0, 50).await.unwrap();
        if let Some(item) = items.into_iter().find(|i| i.id == id) {
            return item;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    let detail = usenet.job_detail(id).ok();
    panic!("job did not finish: {detail:?}");
}

#[actix_web::test]
async fn downloads_from_primary_and_fills_gaps_from_the_fill_server() {
    let data: Vec<u8> = (0..5000u32).map(|i| (i * 31 % 251) as u8).collect();
    let parts = articles("movie.bin", &data, 1000, "m");
    // The primary lacks article 2; the fill server has only article 2.
    let primary: HashMap<_, _> = parts
        .iter()
        .filter(|(id, _)| id != "m-2@test")
        .cloned()
        .collect();
    let fill: HashMap<_, _> = parts
        .iter()
        .filter(|(id, _)| id == "m-2@test")
        .cloned()
        .collect();
    let p = test_server::start(primary, None).await;
    let f = test_server::start(fill, Some(("u", "pw"))).await;
    let mut fill_cfg = test_server::login_config(f.port, "u", "pw");
    fill_cfg.priority = 1;
    let h = harness(vec![test_server::config(p.port), fill_cfg], |_| {}).await;

    let segs: Vec<(&str, u64)> = parts
        .iter()
        .map(|(id, b)| (id.as_str(), b.len() as u64))
        .collect();
    let id = h
        .usenet
        .add_job(NewJob {
            data: nzb::build(&[("movie.bin", segs)], None),
            filename: Some("Movie.2020.nzb".into()),
            source: "test".into(),
            ..Default::default()
        })
        .await
        .unwrap();

    let done = wait_finished(&h.usenet, &id, 20).await;
    assert_eq!(done.status, JobStatus::Completed, "{:?}", done.fail_message);
    let storage = PathBuf::from(done.storage.unwrap());
    assert_eq!(std::fs::read(storage.join("movie.bin")).unwrap(), data);
    assert_eq!(
        f.bodies_served.load(std::sync::atomic::Ordering::SeqCst),
        1,
        "fill server asked only for the gap"
    );
    let status: Vec<_> = h.usenet.servers().iter().map(|s| s.status()).collect();
    assert_eq!(status[0].missing, 1);
    assert_eq!(status[0].articles, 4);
    assert!(status[1].bytes > 0);
}

#[actix_web::test]
async fn paused_queue_waits_and_force_priority_ignores_it() {
    let data = vec![42u8; 2000];
    let parts = articles("a.bin", &data, 1000, "pq");
    let srv = test_server::start(parts.iter().cloned().collect(), None).await;
    let h = harness(vec![test_server::config(srv.port)], |_| {}).await;
    h.usenet.set_paused(true).unwrap();
    let segs: Vec<(&str, u64)> = parts
        .iter()
        .map(|(id, b)| (id.as_str(), b.len() as u64))
        .collect();
    let id = h
        .usenet
        .add_job(NewJob {
            data: nzb::build(&[("a.bin", segs)], None),
            filename: Some("A.nzb".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(
        srv.bodies_served.load(std::sync::atomic::Ordering::SeqCst),
        0,
        "nothing while paused"
    );
    h.usenet
        .set_priority(&id, crate::config::models::UsenetPriority::Force)
        .unwrap();
    let done = wait_finished(&h.usenet, &id, 20).await;
    assert_eq!(done.status, JobStatus::Completed);
}

/// A job of `data.bin`, its par2 index and one recovery volume
/// (`data.vol0+4.par2`), served from one server. `drop` names data articles
/// the server doesn't have.
fn as_ref(v: &[(String, u64)]) -> Vec<(&str, u64)> {
    v.iter().map(|(a, b)| (a.as_str(), *b)).collect()
}

async fn par2_job(drop: &[&str]) -> (Harness, test_server::TestServer, String, Vec<u8>) {
    let data: Vec<u8> = (0..8192u32).map(|i| (i * 17 % 256) as u8).collect();
    let parts = articles("data.bin", &data, 2048, "d");
    let index = super::par2::build::index(&[("data.bin", &data)], 2048);
    let idx_parts = articles("data.par2", &index, 100_000, "i");
    let vol_parts = articles(
        "data.vol0+4.par2",
        b"not really recovery data",
        100_000,
        "v",
    );
    let served: HashMap<_, _> = parts
        .iter()
        .chain(&idx_parts)
        .chain(&vol_parts)
        .filter(|(id, _)| !drop.contains(&id.as_str()))
        .cloned()
        .collect();
    let srv = test_server::start(served, None).await;
    let h = harness(vec![test_server::config(srv.port)], |_| {}).await;
    let segs = |p: &[(String, Vec<u8>)]| {
        p.iter()
            .map(|(id, b)| (id.clone(), b.len() as u64))
            .collect::<Vec<_>>()
    };
    let (d, i, v) = (segs(&parts), segs(&idx_parts), segs(&vol_parts));
    let nzb = nzb::build(
        &[
            ("data.bin", as_ref(&d)),
            ("data.par2", as_ref(&i)),
            ("data.vol0+4.par2", as_ref(&v)),
        ],
        None,
    );
    let id = h
        .usenet
        .add_job(NewJob {
            data: nzb,
            filename: Some("Par2.Job.nzb".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    (h, srv, id, data)
}

#[actix_web::test]
async fn verified_jobs_never_fetch_recovery_volumes() {
    let (h, srv, id, data) = par2_job(&[]).await;
    let done = wait_finished(&h.usenet, &id, 20).await;
    assert_eq!(done.status, JobStatus::Completed, "{:?}", done.fail_message);
    assert!(
        done.post_log
            .iter()
            .any(|s| s.stage == "verify" && s.message.contains("verified")),
        "{:?}",
        done.post_log
    );
    assert_eq!(
        srv.bodies_served.load(std::sync::atomic::Ordering::SeqCst),
        5,
        "4 data + index, no volume"
    );
    let storage = PathBuf::from(done.storage.unwrap());
    assert_eq!(std::fs::read(storage.join("data.bin")).unwrap(), data);
}

#[actix_web::test]
async fn damaged_jobs_fetch_just_the_recovery_they_need() {
    let (h, srv, id, _) = par2_job(&["d-2@test"]).await;
    let done = wait_finished(&h.usenet, &id, 20).await;
    let log: Vec<_> = done
        .post_log
        .iter()
        .map(|s| format!("{}: {}", s.stage, s.message))
        .collect();
    assert!(
        log.iter().any(|l| l.contains("1 block(s) to repair")),
        "{log:?}"
    );
    assert!(
        log.iter().any(|l| l.contains("Fetching 1 recovery volume")),
        "{log:?}"
    );
    assert_eq!(
        srv.bodies_served.load(std::sync::atomic::Ordering::SeqCst),
        5,
        "3 data + index + the volume"
    );
    if super::par2::par2_program("").is_none() {
        assert_eq!(done.status, JobStatus::Failed);
        assert!(done.fail_message.unwrap().contains("par2 is not installed"));
    }
}

#[actix_web::test]
async fn downloads_unpacks_and_cleans_up_a_password_protected_split_archive() {
    let tools = super::unpack::Tools::find("", "");
    let Some(sz) = tools.sevenzip.clone() else {
        eprintln!("7z not installed; skipping");
        return;
    };
    let work = std::env::temp_dir().join(format!("playarr-arch-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&work).unwrap();
    let mut x = 0x9e37_79b9_7f4a_7c15u64;
    let payload: Vec<u8> = (0..150_000)
        .map(|_| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x as u8
        })
        .collect();
    std::fs::write(work.join("episode.mkv"), &payload).unwrap();
    assert!(
        std::process::Command::new(&sz)
            .args([
                "a",
                "-t7z",
                "-pletmein",
                "-mhe=on",
                "-v50k",
                "ep.7z",
                "episode.mkv"
            ])
            .current_dir(&work)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap()
            .success()
    );
    let mut volumes: Vec<String> = super::unpack::list_files(&work)
        .into_iter()
        .filter(|n| n.contains(".7z."))
        .collect();
    volumes.sort();
    assert!(volumes.len() >= 3);

    let mut all = Vec::new();
    let mut files = Vec::new();
    for (i, v) in volumes.iter().enumerate() {
        let parts = articles(
            v,
            &std::fs::read(work.join(v)).unwrap(),
            20_000,
            &format!("z{i}"),
        );
        files.push((
            v.clone(),
            parts
                .iter()
                .map(|(id, b)| (id.clone(), b.len() as u64))
                .collect::<Vec<_>>(),
        ));
        all.extend(parts);
    }
    std::fs::remove_dir_all(&work).unwrap();
    let srv = test_server::start(all.into_iter().collect(), None).await;
    let h = harness(vec![test_server::config(srv.port)], |_| {}).await;
    let nzb_files: Vec<(&str, Vec<(&str, u64)>)> =
        files.iter().map(|(n, s)| (n.as_str(), as_ref(s))).collect();
    let id = h
        .usenet
        .add_job(NewJob {
            data: nzb::build(&nzb_files, None),
            // The password comes from the name, SABnzbd style.
            filename: Some("Show.S01E02{{letmein}}.nzb".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    let done = wait_finished(&h.usenet, &id, 30).await;
    assert_eq!(
        done.status,
        JobStatus::Completed,
        "{:?} {:?}",
        done.fail_message,
        done.post_log
    );
    let storage = PathBuf::from(done.storage.unwrap());
    assert_eq!(std::fs::read(storage.join("episode.mkv")).unwrap(), payload);
    let left = super::unpack::list_files(&storage);
    assert_eq!(left, vec!["episode.mkv".to_string()], "archives removed");
}

#[actix_web::test]
async fn availability_check_fails_jobs_whose_articles_are_gone() {
    let data = vec![1u8; 20_000];
    let parts = articles("gone.bin", &data, 1000, "g");
    // Only 5 of 20 articles survive, and there is no par2.
    let kept: HashMap<_, _> = parts.iter().take(5).cloned().collect();
    let srv = test_server::start(kept, None).await;
    let h = harness(vec![test_server::config(srv.port)], |c| {
        c.post.check_availability = true
    })
    .await;
    let segs: Vec<(&str, u64)> = parts
        .iter()
        .map(|(id, b)| (id.as_str(), b.len() as u64))
        .collect();
    let id = h
        .usenet
        .add_job(NewJob {
            data: nzb::build(&[("gone.bin", segs)], None),
            filename: Some("Gone.nzb".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    let done = wait_finished(&h.usenet, &id, 20).await;
    assert_eq!(done.status, JobStatus::Failed);
    assert!(
        done.fail_message
            .as_deref()
            .unwrap()
            .contains("Not enough articles"),
        "{:?}",
        done.fail_message
    );
    assert_eq!(
        srv.bodies_served.load(std::sync::atomic::Ordering::SeqCst),
        0,
        "nothing downloaded"
    );
    assert!(done.can_retry);
    assert!(
        !h.base.join("incomplete").join("Gone").exists(),
        "failed files removed"
    );

    // A retry queues it again from the stored NZB.
    let again = h.usenet.retry_job(&id).await.unwrap();
    assert!(h.usenet.job_detail(&again).is_ok());
}

#[actix_web::test]
async fn downloads_stop_once_missing_data_exceeds_the_recovery_data() {
    let data = vec![3u8; 40_000];
    let parts = articles("big.bin", &data, 1000, "b");
    // The first articles are gone; the rest exist. No par2.
    let kept: HashMap<_, _> = parts.iter().skip(4).cloned().collect();
    let srv = test_server::start(kept, None).await;
    let h = harness(vec![test_server::config(srv.port)], |_| {}).await;
    let segs: Vec<(&str, u64)> = parts
        .iter()
        .map(|(id, b)| (id.as_str(), b.len() as u64))
        .collect();
    let id = h
        .usenet
        .add_job(NewJob {
            data: nzb::build(&[("big.bin", segs)], None),
            filename: Some("Big.nzb".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    let done = wait_finished(&h.usenet, &id, 20).await;
    assert_eq!(done.status, JobStatus::Failed);
    assert!(
        done.fail_message.as_deref().unwrap().contains("missing"),
        "{:?}",
        done.fail_message
    );
}

/// Serve files as one job and wait for its end.
async fn run_job(
    name: &str,
    files: &[(&str, Vec<u8>)],
    tweak: impl FnOnce(&mut UsenetConfig),
) -> (Harness, HistoryItem) {
    let mut served = HashMap::new();
    let mut listed = Vec::new();
    for (i, (file, data)) in files.iter().enumerate() {
        let parts = articles(file, data, 50_000, &format!("f{i}"));
        listed.push((
            *file,
            parts
                .iter()
                .map(|(id, b)| (id.clone(), b.len() as u64))
                .collect::<Vec<_>>(),
        ));
        served.extend(parts);
    }
    let srv = test_server::start(served, None).await;
    let h = harness(vec![test_server::config(srv.port)], tweak).await;
    let listed: Vec<(&str, Vec<(&str, u64)>)> =
        listed.iter().map(|(n, s)| (*n, as_ref(s))).collect();
    let id = h
        .usenet
        .add_job(NewJob {
            data: nzb::build(&listed, None),
            filename: Some(format!("{name}.nzb")),
            ..Default::default()
        })
        .await
        .unwrap();
    let done = wait_finished(&h.usenet, &id, 20).await;
    (h, done)
}

#[actix_web::test]
async fn obfuscated_jobs_get_their_names_back() {
    let video = [&[0x1a, 0x45, 0xdf, 0xa3][..], &[7; 9000]].concat();
    // The par2 index has no extension either, and knows the file's real name
    let index = super::par2::build::index(&[("b082fa0beaa644d3aa01045d5b8d0b36.mkv", &video)], 4096);
    let files = [("f00dfeedfacecafe", video.clone()), ("deadbeefdeadbeef", index)];
    let (_h, done) = run_job("Film.2020.1080p", &files, |c| c.post.deobfuscate = true).await;
    assert_eq!(done.status, JobStatus::Completed, "{:?}", done.fail_message);
    let storage = PathBuf::from(done.storage.unwrap());
    assert_eq!(
        std::fs::read(storage.join("Film.2020.1080p.mkv")).unwrap(),
        video,
        "{:?}",
        done.post_log
    );
}

#[actix_web::test]
async fn unwanted_files_fail_the_job_or_are_deleted() {
    use crate::config::models::UnwantedAction;
    let files = [("Film.mkv", vec![1; 5000]), ("codec.exe", vec![2; 100])];
    let (_h, done) = run_job("Film", &files, |_| {}).await;
    assert_eq!(done.status, JobStatus::Failed);
    assert!(done.fail_message.unwrap().contains("codec.exe"));
    let (_h, done) = run_job("Film", &files, |c| {
        c.post.unwanted_action = UnwantedAction::Delete
    })
    .await;
    assert_eq!(done.status, JobStatus::Completed, "{:?}", done.fail_message);
    let storage = PathBuf::from(done.storage.unwrap());
    assert_eq!(super::unpack::list_files(&storage), ["Film.mkv"]);
}

#[actix_web::test]
async fn archives_are_judged_by_their_contents_before_unpacking() {
    let tools = super::unpack::Tools::find("", "");
    let Some(sz) = tools.sevenzip.clone() else {
        eprintln!("7z not installed; skipping");
        return;
    };
    let work = std::env::temp_dir().join(format!("playarr-insp-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&work).unwrap();
    std::fs::write(work.join("film.mkv"), vec![3; 400]).unwrap();
    std::fs::write(work.join("film.lnk"), vec![3; 400]).unwrap();
    for (archive, file, extra) in [
        ("open.7z", "film.lnk", vec![]),
        ("locked.7z", "film.mkv", vec!["-psecret"]),
        ("sealed.7z", "film.mkv", vec!["-psecret", "-mhe=on"]),
    ] {
        let ok = std::process::Command::new(&sz)
            .arg("a")
            .args(extra)
            .args([archive, file])
            .current_dir(&work)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap()
            .success();
        assert!(ok);
    }
    let look = async |name: &str, passwords: &[String]| {
        let set = super::unpack::archive_sets(&[name.to_string()]).remove(0);
        super::unpack::inspect(&tools, &set, &work, passwords)
            .await
            .unwrap()
    };
    assert_eq!(look("open.7z", &[]).await.names, ["film.lnk"]);
    assert!(look("locked.7z", &[]).await.locked);
    assert!(!look("locked.7z", &["maybe".into()]).await.locked);
    assert!(look("sealed.7z", &["wrong".into()]).await.locked);
    let opened = look("sealed.7z", &["wrong".into(), "secret".into()]).await;
    assert_eq!((opened.names, opened.locked), (vec!["film.mkv".to_string()], false));
    std::fs::remove_dir_all(work).unwrap();
}

#[cfg(unix)]
#[actix_web::test]
async fn scripts_get_sabnzbds_arguments_and_variables() {
    use std::os::unix::fs::PermissionsExt;
    let dir = std::env::temp_dir().join(format!("playarr-script-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let script = dir.join("after.sh");
    std::fs::write(
        &script,
        "#!/bin/sh\necho \"n=$# cat=$5 status=$7\"\necho \"$SAB_FINAL_NAME|$SAB_PP_STATUS|$SAB_FAIL_MSG\"\n[ \"$1\" = \"$SAB_COMPLETE_DIR\" ] || exit 9\nexit $CODE\n",
    )
    .unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    let path = script.to_string_lossy().into_owned();
    let good = [("Film.mkv", vec![1; 500])];
    let (_h, done) = run_job("My $(film)", &good, |c| c.post.script = path.clone()).await;
    assert_eq!(done.status, JobStatus::Completed);
    let step = done.post_log.iter().find(|s| s.stage == "script").unwrap();
    assert!(step.ok, "{step:?}");
    assert_eq!(step.output.as_deref(), Some("n=8 cat= status=0\nMy $(film)|0|"));

    // For failed jobs only when asked to, with the reason
    let bad = [("Film.exe", vec![1; 500]), ("Film.mkv", vec![1; 500])];
    let (_h, done) = run_job("Bad", &bad, |c| {
        c.post.script = path.clone();
        c.post.script_on_failure = true;
    })
    .await;
    assert_eq!(done.status, JobStatus::Failed);

    // A failing script fails the job when set to, and the files stay
    std::fs::write(&script, "#!/bin/sh\nexit 3\n").unwrap();
    let (_h, done) = run_job("Film", &good, |c| {
        c.post.script = path.clone();
        c.post.script_can_fail = true;
    })
    .await;
    assert_eq!(done.status, JobStatus::Failed);
    assert!(PathBuf::from(done.storage.unwrap()).join("Film.mkv").exists());
    std::fs::remove_dir_all(dir).unwrap();
}

#[actix_web::test]
async fn servers_stop_at_their_quota_and_the_rest_go_on() {
    let data = vec![9u8; 3000];
    let parts = articles("a.bin", &data, 1000, "qu");
    let used = test_server::start(parts.iter().cloned().collect(), None).await;
    let spare = test_server::start(parts.iter().cloned().collect(), None).await;
    let mut first = test_server::config(used.port);
    first.quota_gb = 1;
    let mut second = test_server::config(spare.port);
    second.priority = 1;
    second.enabled = false;
    let h = harness(vec![first.clone(), second.clone()], |_| {}).await;
    // It already sent its GB today
    let id = first.id.clone();
    h.usenet
        .db
        .write(move |c| {
            c.execute(
                "INSERT INTO usenet_server_stats (server_id, day, bytes, articles) VALUES (?1, ?2, ?3, 1)",
                rusqlite::params![id, chrono::Local::now().format("%Y-%m-%d").to_string(), 1i64 << 30],
            )
        })
        .await
        .unwrap();
    h.usenet.load_quotas().await;
    assert!(h.usenet.quotas_used_up().is_some());
    let segs: Vec<(&str, u64)> = parts
        .iter()
        .map(|(id, b)| (id.as_str(), b.len() as u64))
        .collect();
    let id = h
        .usenet
        .add_job(NewJob {
            data: nzb::build(&[("a.bin", segs)], None),
            filename: Some("Q.nzb".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(h.usenet.job_detail(&id).unwrap().job.missing_articles, 0);
    assert_eq!(used.bodies_served.load(std::sync::atomic::Ordering::SeqCst), 0);

    second.enabled = true;
    h.usenet.config.write().unwrap().usenet.servers = vec![first, second];
    h.usenet.reload_servers();
    assert!(h.usenet.servers()[0].over_quota(), "counters outlive a settings change");
    let done = wait_finished(&h.usenet, &id, 20).await;
    assert_eq!(done.status, JobStatus::Completed, "{:?}", done.fail_message);
    assert_eq!(used.bodies_served.load(std::sync::atomic::Ordering::SeqCst), 0);
    h.usenet.save_server_stats().await;
    h.usenet.save_server_stats().await;
    let id = format!("srv-{}", spare.port);
    let bytes: i64 = h
        .usenet
        .db
        .read(move |c| {
            c.query_row("SELECT bytes FROM usenet_server_stats WHERE server_id = ?1", [id], |r| r.get(0))
        })
        .await
        .unwrap();
    assert!(bytes > 3000 && bytes < 6000, "counted once: {bytes}");
}

#[actix_web::test]
async fn downloads_keep_to_the_speed_limit() {
    use crate::config::models::{LimitUnit, SpeedLimit};
    let data = vec![5u8; 400_000];
    let parts = articles("a.bin", &data, 50_000, "sl");
    let srv = test_server::start(parts.iter().cloned().collect(), None).await;
    let h = harness(vec![test_server::config(srv.port)], |c| {
        c.speed_limit = SpeedLimit { value: 0.2, unit: LimitUnit::Mbs };
    })
    .await;
    let segs: Vec<(&str, u64)> = parts
        .iter()
        .map(|(id, b)| (id.as_str(), b.len() as u64))
        .collect();
    let started = std::time::Instant::now();
    let id = h
        .usenet
        .add_job(NewJob {
            data: nzb::build(&[("a.bin", segs)], None),
            filename: Some("L.nzb".into()),
            ..Default::default()
        })
        .await
        .unwrap();
    let done = wait_finished(&h.usenet, &id, 20).await;
    assert_eq!(done.status, JobStatus::Completed);
    // 400 KB at 210 KB/s: about 1.9 s, less the last article's share
    assert!(started.elapsed() > Duration::from_millis(1400), "{:?}", started.elapsed());
}

#[test]
fn settings_survive_the_config_file() {
    use crate::config::models::{ScheduleAction, ScheduleEntry, SpeedLimit};
    let mut cfg = AppConfig::default();
    cfg.usenet.servers = vec![test_server::config(1)];
    cfg.usenet.schedule = vec![ScheduleEntry {
        enabled: true,
        days: vec![1],
        time: "08:00".into(),
        action: ScheduleAction::Limit,
        limit: Some(SpeedLimit::default()),
    }];
    let text = toml::to_string_pretty(&cfg).unwrap();
    let back: AppConfig = toml::from_str(&text).unwrap();
    assert_eq!(back.usenet.schedule, cfg.usenet.schedule);
    assert_eq!(back.usenet.servers, cfg.usenet.servers);
}

#[actix_web::test]
async fn failed_jobs_go_on_from_the_files_they_have() {
    // Not an archive at all, so unpacking fails
    let files = [("Film.7z", vec![1; 120_000]), ("Film.txt", vec![2; 100])];
    let (h, done) = run_job("Film", &files, |c| c.post.keep_failed_files = true).await;
    assert_eq!(done.status, JobStatus::Failed);
    assert!(done.can_reprocess);
    h.usenet.config.write().unwrap().usenet.post.unpack = false;
    h.usenet.reprocess(&done.id).await.unwrap();
    // It is either still queued or done: one entry, under the same id
    let done = wait_finished(&h.usenet, &done.id, 20).await;
    assert_eq!(done.status, JobStatus::Completed, "{:?}", done.post_log);
    assert!(done.can_run_script && !done.can_reprocess);
    let (id, bytes) = done.servers.first_key_value().unwrap();
    assert!(id.starts_with("srv-") && *bytes > 120_000, "{:?}", done.servers);
    assert!(
        done.post_log.iter().any(|s| s.message.starts_with("Downloaded ")),
        "{:?}",
        done.post_log
    );
    let history = h.usenet.server_history(7).await.unwrap();
    assert_eq!(history.days.len(), 7);
    let server = &history.servers[0];
    assert_eq!(server.daily[6] as u64, *bytes);
    assert_eq!((server.articles, server.totals.today), (4, server.daily[6]));

    let none = h.usenet.reprocess(&done.id).await;
    assert!(none.unwrap_err().to_string().contains("No script"));
}

#[cfg(unix)]
#[actix_web::test]
async fn a_script_can_be_run_again_on_a_finished_job() {
    use std::os::unix::fs::PermissionsExt;
    let dir = std::env::temp_dir().join(format!("playarr-rerun-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let script = dir.join("after.sh");
    std::fs::write(&script, "#!/bin/sh\nexit 1\n").unwrap();
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
    let (h, done) = run_job("Film", &[("Film.mkv", vec![1; 500])], |c| {
        c.post.script = script.to_string_lossy().into();
        c.post.script_can_fail = true;
    })
    .await;
    assert_eq!(done.status, JobStatus::Failed);
    std::fs::write(&script, "#!/bin/sh\necho fine now\n").unwrap();
    h.usenet.reprocess(&done.id).await.unwrap();
    for _ in 0..50 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        if h.usenet.history_item(&done.id).await.unwrap().status == JobStatus::Completed {
            break;
        }
    }
    let item = h.usenet.history_item(&done.id).await.unwrap();
    assert_eq!((item.status, &item.fail_message), (JobStatus::Completed, &None));
    assert!(item.post_log.last().unwrap().message.contains("fine now"));
    std::fs::remove_dir_all(dir).unwrap();
}

fn nzb_of(name: &str, parts: &[(String, Vec<u8>)]) -> Vec<u8> {
    let segs = parts
        .iter()
        .map(|(id, b)| (id.as_str(), b.len() as u64))
        .collect();
    nzb::build(&[(name, segs)], None)
}

fn job(name: &str, data: Vec<u8>) -> NewJob {
    NewJob {
        data,
        filename: Some(format!("{name}.nzb")),
        ..Default::default()
    }
}

#[cfg(unix)]
fn script(dir: &std::path::Path, text: &str) -> String {
    use std::os::unix::fs::PermissionsExt;
    let path = dir.join("after.sh");
    std::fs::write(&path, format!("#!/bin/sh\n{text}\n")).unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    path.to_string_lossy().into_owned()
}

#[actix_web::test]
async fn an_article_a_server_chokes_on_does_not_hold_up_the_job() {
    let mut parts = articles("a.bin", &[5; 2000], 1000, "c");
    parts[1].0 = "code-503-c@test".into();
    let srv = test_server::start(parts.iter().cloned().collect(), None).await;
    let h = harness(vec![test_server::config(srv.port)], |_| {}).await;
    let id = h.usenet.add_job(job("A", nzb_of("a.bin", &parts))).await.unwrap();
    let done = wait_finished(&h.usenet, &id, 25).await;
    assert_eq!(done.status, JobStatus::Failed);
    assert_eq!(srv.bodies_served.load(std::sync::atomic::Ordering::SeqCst), 4);
}

#[actix_web::test]
async fn a_deleted_job_can_be_added_again_at_once() {
    let mut parts = articles("a.bin", &[5; 3000], 1000, "x");
    // Keeps the first job, and its file, open
    let good = parts.clone();
    parts[2].0 = "code-400-x@test".into();
    let srv = test_server::start(good.iter().cloned().collect(), None).await;
    let h = harness(vec![test_server::config(srv.port)], |_| {}).await;
    let id = h.usenet.add_job(job("A", nzb_of("a.bin", &parts))).await.unwrap();
    for _ in 0..50 {
        if h.usenet.job_detail(&id).unwrap().files[0].done == 2 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    h.usenet.delete_job(&id, true).await.unwrap();
    let id = h.usenet.add_job(job("A", nzb_of("a.bin", &good))).await.unwrap();
    let done = wait_finished(&h.usenet, &id, 20).await;
    assert_eq!(done.status, JobStatus::Completed, "{:?}", done.fail_message);
    let file = PathBuf::from(done.storage.unwrap()).join("a.bin");
    assert_eq!(std::fs::read(file).unwrap(), vec![5; 3000]);
}

#[actix_web::test]
async fn a_job_added_twice_at_once_is_queued_once() {
    let h = harness(vec![], |_| {}).await;
    let data = nzb_of("a.bin", &articles("a.bin", &[5; 100], 100, "t"));
    let (a, b) = tokio::join!(
        h.usenet.add_job(job("A", data.clone())),
        h.usenet.add_job(job("A", data))
    );
    assert!(a.is_ok() != b.is_ok(), "{a:?} {b:?}");
}

#[actix_web::test]
async fn a_retry_that_cannot_be_queued_keeps_the_failed_job() {
    let bad = [("Film.7z", vec![1; 1000])];
    let (h, done) = run_job("Film", &bad, |_| {}).await;
    assert_eq!(done.status, JobStatus::Failed);
    h.usenet.set_paused(true).unwrap();
    let other = nzb_of("b.bin", &articles("b.bin", &[5; 100], 100, "o"));
    let blocker = h.usenet.add_job(job("Film", other)).await.unwrap();
    assert!(h.usenet.retry_job(&done.id).await.is_err());
    assert!(h.usenet.history_item(&done.id).await.unwrap().can_retry);
    h.usenet.delete_job(&blocker, true).await.unwrap();
    h.usenet.retry_job(&done.id).await.unwrap();
    assert!(h.usenet.history_item(&done.id).await.is_err());
}

#[actix_web::test]
async fn articles_are_not_called_gone_while_a_server_is_down() {
    let parts = articles("a.bin", &[5; 2000], 1000, "s");
    let srv = test_server::start(HashMap::new(), None).await;
    let mut down = test_server::config(1);
    down.priority = 1;
    let h = harness(vec![test_server::config(srv.port), down], |c| {
        c.post.check_availability = true
    })
    .await;
    let id = h.usenet.add_job(job("A", nzb_of("a.bin", &parts))).await.unwrap();
    tokio::time::sleep(Duration::from_secs(3)).await;
    let detail = h.usenet.job_detail(&id).expect("still queued");
    assert!(detail.fail_message.is_none(), "{detail:?}");
}

#[actix_web::test]
async fn files_without_a_name_may_be_the_recovery_data() {
    let data = articles("0f3a9c", &[5; 5000], 1000, "da");
    let rest = articles("77be01", &[6; 3000], 1000, "re");
    let served = data.iter().skip(1).chain(&rest).cloned().collect();
    let srv = test_server::start(served, None).await;
    let h = harness(vec![test_server::config(srv.port)], |_| {}).await;
    let list = |p: &[(String, Vec<u8>)]| -> Vec<(String, u64)> {
        p.iter().map(|(id, b)| (id.clone(), b.len() as u64)).collect()
    };
    let (d, r) = (list(&data), list(&rest));
    let nzb = nzb::build(&[("0f3a9c", as_ref(&d)), ("77be01", as_ref(&r))], None);
    let id = h.usenet.add_job(job("Hidden", nzb)).await.unwrap();
    let done = wait_finished(&h.usenet, &id, 20).await;
    // Downloaded to the end; only then is it known that there is no par2
    assert!(done.fail_message.unwrap().contains("no par2"));
    assert_eq!(srv.bodies_served.load(std::sync::atomic::Ordering::SeqCst), 7);
}

#[actix_web::test]
async fn the_queue_stays_paused_after_a_restart() {
    let h = harness(vec![], |_| {}).await;
    let restart = async || {
        let next = Usenet::new(h.usenet.config.clone(), h.usenet.db.clone());
        next.start().await.unwrap();
        next.lock_queue().unwrap().paused
    };
    h.usenet.set_paused(true).unwrap();
    h.usenet.persist_now().await.unwrap();
    assert!(restart().await);
    h.usenet.set_paused(false).unwrap();
    h.usenet.persist_now().await.unwrap();
    assert!(!restart().await);
}

#[cfg(unix)]
#[actix_web::test]
async fn a_failed_job_only_gets_its_failure_script() {
    let dir = std::env::temp_dir().join(format!("playarr-fscript-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let runs = dir.join("runs");
    let path = script(&dir, &format!("echo \"$SAB_PP_STATUS\" >> '{}'\nsleep 3", runs.display()));
    let parts = articles("a.bin", &[5; 4000], 1000, "fs");
    let srv = test_server::start(parts.iter().take(2).cloned().collect(), None).await;
    let h = harness(vec![test_server::config(srv.port)], |c| {
        c.post.script = path;
        c.post.script_on_failure = true;
    })
    .await;
    let id = h.usenet.add_job(job("A", nzb_of("a.bin", &parts))).await.unwrap();
    let done = wait_finished(&h.usenet, &id, 20).await;
    assert_eq!(done.status, JobStatus::Failed);
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let runs = std::fs::read_to_string(runs).unwrap();
    assert_eq!(runs.lines().count(), 1, "{runs}");
    std::fs::remove_dir_all(dir).unwrap();
}

#[cfg(unix)]
#[actix_web::test]
async fn a_restart_during_the_script_keeps_the_result() {
    let dir = std::env::temp_dir().join(format!("playarr-rscript-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    let started = dir.join("started");
    // Hangs the first time only
    let path = script(
        &dir,
        &format!("[ -e '{0}' ] && exit 0\ntouch '{0}'\nsleep 8", started.display()),
    );
    // Good and failed jobs alike
    for (name, code) in [("a.bin", JobStatus::Completed), ("a.7z", JobStatus::Failed)] {
        let _ = std::fs::remove_file(&started);
        let parts = articles(name, &[5; 1000], 1000, "rs");
        let srv = test_server::start(parts.iter().cloned().collect(), None).await;
        let h = harness(vec![test_server::config(srv.port)], |c| {
            c.post.script = path.clone();
            c.post.script_on_failure = true;
        })
        .await;
        let id = h.usenet.add_job(job("A", nzb_of(name, &parts))).await.unwrap();
        while !started.exists() {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        h.usenet.persist_now().await.unwrap();
        let next = Usenet::new(h.usenet.config.clone(), h.usenet.db.clone());
        next.start().await.unwrap();
        let done = wait_finished(&next, &id, 6).await;
        assert_eq!(done.status, code, "{:?}", done.fail_message);
        if code == JobStatus::Completed {
            assert!(PathBuf::from(done.storage.unwrap()).join(name).exists());
        } else {
            let why = done.fail_message.unwrap();
            assert!(why.contains("Unpacking failed"), "{why}");
        }
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[actix_web::test]
async fn archives_inside_archives_of_the_same_name_are_unpacked() {
    let Some(sz) = super::unpack::Tools::find("", "").sevenzip else {
        eprintln!("7z not installed; skipping");
        return;
    };
    let work = std::env::temp_dir().join(format!("playarr-nest-{}", uuid::Uuid::new_v4()));
    for outer in ["Show.zip", "Show.7z"] {
        std::fs::create_dir_all(work.join("out")).unwrap();
        std::fs::write(work.join("Show.mkv"), vec![3; 400]).unwrap();
        for (archive, file) in [("Show.7z", "Show.mkv"), (&*format!("out/{outer}"), "Show.7z")] {
            let ok = std::process::Command::new(&sz)
                .args(["a", archive, file])
                .current_dir(&work)
                .stdout(std::process::Stdio::null())
                .status()
                .unwrap()
                .success();
            assert!(ok);
        }
        let data = std::fs::read(work.join("out").join(outer)).unwrap();
        for direct in [true, false] {
            let files = [(outer, data.clone())];
            let (_h, done) = run_job("Show", &files, |c| c.post.direct_unpack = direct).await;
            assert_eq!(done.status, JobStatus::Completed, "{:?}", done.post_log);
            let left = super::unpack::list_files(&PathBuf::from(done.storage.unwrap()));
            assert_eq!(left, ["Show.mkv"], "{outer} {direct}");
        }
        std::fs::remove_dir_all(&work).unwrap();
    }
}
