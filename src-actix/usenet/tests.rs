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
    // Tests run without par2/7z unless a test sets them up.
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
