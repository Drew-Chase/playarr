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

pub async fn harness(servers: Vec<NewsServerConfig>, tweak: impl FnOnce(&mut UsenetConfig)) -> Harness {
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
    let config = Arc::new(RwLock::new(AppConfig { usenet: usenet_cfg, ..Default::default() }));
    let usenet = Usenet::new(config, Db::open_temporary().unwrap());
    usenet.start().await.unwrap();
    Harness { usenet, base }
}

/// Split `data` into yEnc articles of `part` bytes named `prefix-N@test`.
pub fn articles(name: &str, data: &[u8], part: usize, prefix: &str) -> Vec<(String, Vec<u8>)> {
    data.chunks(part)
        .enumerate()
        .map(|(i, chunk)| {
            let body = yenc::encode_part(chunk, name, data.len() as u64, Some((i as u32 + 1, (i * part) as u64)));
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
    let primary: HashMap<_, _> = parts.iter().filter(|(id, _)| id != "m-2@test").cloned().collect();
    let fill: HashMap<_, _> = parts.iter().filter(|(id, _)| id == "m-2@test").cloned().collect();
    let p = test_server::start(primary, None).await;
    let f = test_server::start(fill, Some(("u", "pw"))).await;
    let mut fill_cfg = test_server::login_config(f.port, "u", "pw");
    fill_cfg.priority = 1;
    let h = harness(vec![test_server::config(p.port), fill_cfg], |_| {}).await;

    let segs: Vec<(&str, u64)> = parts.iter().map(|(id, b)| (id.as_str(), b.len() as u64)).collect();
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
    assert_eq!(f.bodies_served.load(std::sync::atomic::Ordering::SeqCst), 1, "fill server asked only for the gap");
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
    let segs: Vec<(&str, u64)> = parts.iter().map(|(id, b)| (id.as_str(), b.len() as u64)).collect();
    let id = h
        .usenet
        .add_job(NewJob { data: nzb::build(&[("a.bin", segs)], None), filename: Some("A.nzb".into()), ..Default::default() })
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(1500)).await;
    assert_eq!(srv.bodies_served.load(std::sync::atomic::Ordering::SeqCst), 0, "nothing while paused");
    h.usenet.set_priority(&id, crate::config::models::UsenetPriority::Force).unwrap();
    let done = wait_finished(&h.usenet, &id, 20).await;
    assert_eq!(done.status, JobStatus::Completed);
}
