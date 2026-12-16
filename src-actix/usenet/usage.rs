//! How much each news server sent, by day, and the quotas that stop using
//! one once its plan is used up.

use std::sync::atomic::Ordering;

use chrono::{Datelike, Days, Local, Months, NaiveDate, TimeZone};
use log::warn;
use rusqlite::params;
use serde::Serialize;

use super::Usenet;
use super::pool::ServerPool;
use crate::config::models::{NewsServerConfig, QuotaPeriod};
use crate::http_error::Result;

const GIB: u64 = 1024 * 1024 * 1024;

/// What the UI shows about a server's quota.
#[derive(Debug, Clone, Serialize)]
pub struct QuotaStatus {
    pub used: u64,
    pub limit: u64,
    /// When it starts over; never for a block of data.
    pub resets_at: Option<i64>,
}

#[derive(Debug, Default, Clone, Serialize)]
pub struct ServerTotals {
    pub server_id: String,
    pub total: i64,
    pub today: i64,
    pub week: i64,
    pub month: i64,
}

#[derive(Debug, Serialize)]
pub struct ServerDays {
    /// `None` for a server that was removed from the settings.
    pub name: Option<String>,
    /// Bytes per day, in the order of `ServerHistory::days`.
    pub daily: Vec<i64>,
    /// Articles sent, not found, and failed connections in those days.
    pub articles: i64,
    pub missing: i64,
    pub errors: i64,
    #[serde(flatten)]
    pub totals: ServerTotals,
}

#[derive(Debug, Serialize)]
pub struct ServerHistory {
    pub days: Vec<String>,
    pub servers: Vec<ServerDays>,
}

/// The first day of the period `today` is in, and of the next one.
fn period(today: NaiveDate, period: QuotaPeriod, reset_day: u32) -> Option<(NaiveDate, NaiveDate)> {
    match period {
        QuotaPeriod::Day => Some((today, today + Days::new(1))),
        QuotaPeriod::Week => {
            let reset = reset_day.clamp(1, 7);
            let since = (today.weekday().number_from_monday() + 7 - reset) % 7;
            let start = today - Days::new(u64::from(since));
            Some((start, start + Days::new(7)))
        }
        QuotaPeriod::Month => {
            // The 31st means the last day in shorter months
            let on = |first: NaiveDate| {
                let last = first + Months::new(1) - Days::new(1);
                first
                    .with_day(reset_day.clamp(1, 31).min(last.day()))
                    .unwrap_or(last)
            };
            let first = today.with_day(1)?;
            let this = on(first);
            if today >= this {
                Some((this, on(first + Months::new(1))))
            } else {
                Some((on(first - Months::new(1)), this))
            }
        }
        QuotaPeriod::Total => None,
    }
}

fn current_period(cfg: &NewsServerConfig) -> Option<(NaiveDate, NaiveDate)> {
    period(
        Local::now().date_naive(),
        cfg.quota_period,
        cfg.quota_reset_day,
    )
}

impl ServerPool {
    /// Bytes since the last save.
    fn unsaved(&self) -> u64 {
        let c = &self.counters;
        c.bytes
            .load(Ordering::Relaxed)
            .saturating_sub(c.saved[0].load(Ordering::Relaxed))
    }

    pub fn quota(&self) -> Option<QuotaStatus> {
        let limit = u64::from(self.config.quota_gb) * GIB;
        (limit > 0).then(|| QuotaStatus {
            used: self.counters.period.load(Ordering::Relaxed) + self.unsaved(),
            limit,
            resets_at: current_period(&self.config).and_then(|(_, next)| {
                Local
                    .from_local_datetime(&next.and_hms_opt(0, 0, 0)?)
                    .earliest()
                    .map(|t| t.timestamp())
            }),
        })
    }

    /// Whether the server's quota is used up.
    pub fn over_quota(&self) -> bool {
        let limit = u64::from(self.config.quota_gb) * GIB;
        limit > 0 && self.counters.period.load(Ordering::Relaxed) + self.unsaved() >= limit
    }
}

impl Usenet {
    /// Why nothing downloads, when every server's quota is used up.
    pub(crate) fn quotas_used_up(&self) -> Option<String> {
        let servers = self.servers();
        (!servers.is_empty() && servers.iter().all(|s| s.over_quota()))
            .then(|| "Every news server's quota is used up".to_string())
    }

    /// Add what each server sent since the last save to today's row.
    pub(crate) async fn save_server_stats(&self) {
        let _one_at_a_time = self.stats_lock.lock().await;
        let day = Local::now().format("%Y-%m-%d").to_string();
        let mut rows = Vec::new();
        for pool in self.servers().iter() {
            let c = &pool.counters;
            let now =
                [&c.bytes, &c.articles, &c.missing, &c.errors].map(|n| n.load(Ordering::Relaxed));
            let new: [i64; 4] = std::array::from_fn(|i| {
                now[i].saturating_sub(c.saved[i].load(Ordering::Relaxed)) as i64
            });
            if new.iter().any(|n| *n > 0) {
                rows.push((pool.clone(), now, new));
            }
        }
        if !rows.is_empty() {
            let insert: Vec<_> = rows
                .iter()
                .map(|(p, _, new)| (p.config.id.clone(), *new))
                .collect();
            let saved = self
                .db
                .write(move |c| {
                    let tx = c.transaction()?;
                    for (id, [bytes, articles, missing, errors]) in insert {
                        tx.execute(
                            "INSERT INTO usenet_server_stats (server_id, day, bytes, articles, missing, errors)
                             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                             ON CONFLICT (server_id, day) DO UPDATE SET bytes = bytes + ?3,
                                articles = articles + ?4, missing = missing + ?5, errors = errors + ?6",
                            params![id, day, bytes, articles, missing, errors],
                        )?;
                    }
                    tx.commit()
                })
                .await;
            if let Err(e) = saved {
                warn!("Saving news server statistics failed: {e}");
                return;
            }
            for (pool, now, _) in &rows {
                for (saved, n) in pool.counters.saved.iter().zip(now) {
                    saved.store(*n, Ordering::Relaxed);
                }
            }
        }
        self.load_quotas().await;
    }

    /// Totals per server, for the downloader page and the SABnzbd API.
    pub(crate) async fn server_totals(&self) -> Result<Vec<ServerTotals>> {
        let today = Local::now().format("%Y-%m-%d").to_string();
        let mut totals = self
            .db
            .read(move |c| {
                let mut stmt = c.prepare(
                    "SELECT server_id, SUM(bytes), SUM(CASE WHEN day = ?1 THEN bytes ELSE 0 END),
                            SUM(CASE WHEN day >= date(?1, '-6 days') THEN bytes ELSE 0 END),
                            SUM(CASE WHEN day >= date(?1, '-29 days') THEN bytes ELSE 0 END)
                     FROM usenet_server_stats GROUP BY server_id",
                )?;
                stmt.query_map([today], |r| {
                    Ok(ServerTotals {
                        server_id: r.get(0)?,
                        total: r.get(1)?,
                        today: r.get(2)?,
                        week: r.get(3)?,
                        month: r.get(4)?,
                    })
                })?
                .collect::<rusqlite::Result<Vec<_>>>()
            })
            .await?;
        // What came in since the last save
        for pool in self.servers().iter() {
            let id = &pool.config.id;
            let extra = pool.unsaved() as i64;
            if !totals.iter().any(|t| t.server_id == *id) {
                totals.push(ServerTotals {
                    server_id: id.clone(),
                    ..Default::default()
                });
            }
            for t in totals.iter_mut().filter(|t| t.server_id == *id) {
                t.total += extra;
                t.today += extra;
                t.week += extra;
                t.month += extra;
            }
        }
        Ok(totals)
    }

    /// What each server sent on each of the last `days` days.
    pub(crate) async fn server_history(&self, days: u32) -> Result<ServerHistory> {
        self.save_server_stats().await;
        let totals = self.server_totals().await?;
        let today = Local::now().date_naive();
        let dates: Vec<String> = (0..u64::from(days))
            .rev()
            .map(|d| (today - Days::new(d)).format("%Y-%m-%d").to_string())
            .collect();
        let from = dates.first().cloned().unwrap_or_default();
        let rows: Vec<(String, String, [i64; 4])> = self
            .db
            .read(move |c| {
                let mut stmt = c.prepare(
                    "SELECT server_id, day, bytes, articles, missing, errors
                     FROM usenet_server_stats WHERE day >= ?1",
                )?;
                stmt.query_map([from], |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        [r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?],
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()
            })
            .await?;
        let configured = self.usenet_config().servers;
        let mut servers: Vec<ServerDays> = totals
            .into_iter()
            .map(|totals| {
                let known = configured.iter().find(|s| s.id == totals.server_id);
                let mut out = ServerDays {
                    name: known.map(|s| {
                        if s.name.is_empty() {
                            s.host.clone()
                        } else {
                            s.name.clone()
                        }
                    }),
                    daily: vec![0; dates.len()],
                    articles: 0,
                    missing: 0,
                    errors: 0,
                    totals,
                };
                for (id, day, [bytes, articles, missing, errors]) in &rows {
                    if *id != out.totals.server_id {
                        continue;
                    }
                    if let Ok(i) = dates.binary_search(day) {
                        out.daily[i] += bytes;
                        out.articles += articles;
                        out.missing += missing;
                        out.errors += errors;
                    }
                }
                out
            })
            .collect();
        // In the order of the settings, so a server keeps its colour;
        // removed ones last
        servers.sort_by_key(|s| {
            configured
                .iter()
                .position(|c| c.id == s.totals.server_id)
                .unwrap_or(usize::MAX)
        });
        Ok(ServerHistory {
            days: dates,
            servers,
        })
    }

    /// Read how much of each quota is used.
    pub(crate) async fn load_quotas(&self) {
        for pool in self.servers().iter().filter(|p| p.config.quota_gb > 0) {
            let id = pool.config.id.clone();
            let from = current_period(&pool.config)
                .map(|(start, _)| start.format("%Y-%m-%d").to_string())
                .unwrap_or_default();
            let used = self
                .db
                .read(move |c| {
                    c.query_row(
                        "SELECT COALESCE(SUM(bytes), 0) FROM usenet_server_stats
                         WHERE server_id = ?1 AND day >= ?2",
                        params![id, from],
                        |r| r.get::<_, i64>(0),
                    )
                })
                .await;
            match used {
                Ok(n) => pool
                    .counters
                    .period
                    .store(n.max(0) as u64, Ordering::Relaxed),
                Err(e) => warn!("Reading a news server's usage failed: {e}"),
            }
        }
        self.wake();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(s: &str) -> NaiveDate {
        s.parse().unwrap()
    }

    #[test]
    fn periods_start_on_the_reset_day() {
        use QuotaPeriod::*;
        // 2026-12-15 is a Tuesday
        let p = |day, kind, reset| period(d(day), kind, reset);
        assert_eq!(
            p("2026-12-15", Day, 1),
            Some((d("2026-12-15"), d("2026-12-16")))
        );
        assert_eq!(
            p("2026-12-15", Week, 1),
            Some((d("2026-12-14"), d("2026-12-21")))
        );
        assert_eq!(
            p("2026-12-15", Week, 3),
            Some((d("2026-12-09"), d("2026-12-16")))
        );
        assert_eq!(
            p("2026-12-15", Month, 10),
            Some((d("2026-12-10"), d("2027-01-10")))
        );
        assert_eq!(
            p("2026-12-15", Month, 20),
            Some((d("2026-11-20"), d("2026-12-20")))
        );
        assert_eq!(
            p("2026-02-15", Month, 31),
            Some((d("2026-01-31"), d("2026-02-28")))
        );
        assert_eq!(p("2026-12-15", Total, 1), None);
    }
}
