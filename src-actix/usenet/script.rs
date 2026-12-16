//! Scripts run after a job. They get the arguments and `SAB_*` environment
//! variables SABnzbd gives its scripts, so scripts written for it work here.
//! The program is started directly, never through a shell.

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use super::Usenet;
use super::queue::{JobStatus, PostStep};
use super::{par2, unpack};
use crate::config::models::UsenetConfig;

/// What a script is told about its job.
pub struct Finished<'a> {
    pub dir: &'a Path,
    /// 0 fine, 1 verification failed, 2 unpacking failed, -1 another failure.
    pub status: i32,
    pub fail_message: &'a str,
}

/// The command for a script. Windows can't start Python and PowerShell
/// scripts by themselves.
fn command(script: &str) -> tokio::process::Command {
    let ext = Path::new(script)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    let with = |program: &str, args: &[&str]| {
        let mut c = tokio::process::Command::new(program);
        c.args(args).arg(script);
        c
    };
    match ext.as_str() {
        "py" if cfg!(windows) => with("python", &[]),
        "ps1" if cfg!(windows) => with(
            "powershell",
            &["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"],
        ),
        _ => tokio::process::Command::new(script),
    }
}

/// The end of what a script printed, for the job's log.
fn tail(text: &str, max: usize) -> String {
    let text = text.trim();
    let mut start = text.len().saturating_sub(max);
    while !text.is_char_boundary(start) {
        start += 1;
    }
    text[start..].to_string()
}

impl Usenet {
    /// The script for a category: its own, or the one for every job.
    fn script_for(cfg: &UsenetConfig, category: &str) -> Option<String> {
        let own = cfg
            .categories
            .iter()
            .find(|c| c.name == category)
            .map(|c| c.script.trim())
            .filter(|s| !s.is_empty());
        let script = own.unwrap_or(cfg.post.script.trim());
        (!script.is_empty() && !script.eq_ignore_ascii_case("none")).then(|| script.to_string())
    }

    /// Run the job's script, if it has one, and log what it said. Returns
    /// whether it went well.
    pub(super) async fn run_script(
        &self,
        id: &str,
        cfg: &UsenetConfig,
        finished: Finished<'_>,
    ) -> bool {
        let Some((job, category)) = self.queue.lock().ok().and_then(|q| {
            q.get(id).map(|j| {
                let group = j
                    .files
                    .iter()
                    .find_map(|f| f.nzb.groups.first().cloned())
                    .unwrap_or_default();
                let vars = [
                    ("SAB_NZO_ID", j.id.clone()),
                    ("SAB_FINAL_NAME", j.name.clone()),
                    ("SAB_FILENAME", format!("{}.nzb", j.name)),
                    ("SAB_CAT", j.category.clone()),
                    ("SAB_GROUP", group),
                    ("SAB_PASSWORD", j.password.clone().unwrap_or_default()),
                    ("SAB_BYTES", j.total_bytes().to_string()),
                    ("SAB_BYTES_TRIED", j.total_bytes().to_string()),
                    ("SAB_BYTES_DOWNLOADED", j.downloaded_bytes().to_string()),
                    ("SAB_DOWNLOAD_TIME", j.download_secs.to_string()),
                    (
                        "SAB_PRIORITY",
                        match super::queue::priority_str(j.priority) {
                            "low" => "-1",
                            "high" => "1",
                            "force" => "2",
                            _ => "0",
                        }
                        .to_string(),
                    ),
                ];
                (vars, j.category.clone())
            })
        }) else {
            return true;
        };
        let Some(script) = Self::script_for(cfg, &category) else {
            return true;
        };
        self.set_status(id, JobStatus::Running);

        let value = |name: &str| {
            job.iter()
                .find(|(k, _)| *k == name)
                .map(|(_, v)| v.clone())
                .unwrap_or_default()
        };
        let tools = unpack::Tools::find(&cfg.post.sevenzip_path, &cfg.post.unrar_path);
        let path = |p: Option<std::path::PathBuf>| {
            p.map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_default()
        };
        let mut cmd = command(&script);
        // SABnzbd's order: folder, NZB name, job name, report number,
        // category, group, status, failure URL
        cmd.arg(finished.dir)
            .arg(value("SAB_FILENAME"))
            .arg(value("SAB_FINAL_NAME"))
            .arg("")
            .arg(&category)
            .arg(value("SAB_GROUP"))
            .arg(finished.status.to_string())
            .arg("")
            .envs(job.iter().map(|(k, v)| (*k, v.as_str())))
            .env("SAB_COMPLETE_DIR", finished.dir)
            .env("SAB_PP_STATUS", finished.status.to_string())
            .env(
                "SAB_STATUS",
                if finished.status == 0 {
                    "Completed"
                } else {
                    "Failed"
                },
            )
            .env("SAB_FAIL_MSG", finished.fail_message)
            .env("SAB_SCRIPT", &script)
            .env("SAB_VERSION", env!("CARGO_PKG_VERSION"))
            .env(
                "SAB_PAR2_COMMAND",
                path(par2::par2_program(&cfg.post.par2_path)),
            )
            .env("SAB_7ZIP_COMMAND", path(tools.sevenzip))
            .env("SAB_RAR_COMMAND", path(tools.unrar))
            .current_dir(finished.dir)
            .stdin(Stdio::null())
            .kill_on_drop(true);

        let minutes = cfg.post.script_timeout_minutes.max(1);
        let limit = Duration::from_secs(u64::from(minutes) * 60);
        let (ok, message, output) = match tokio::time::timeout(limit, cmd.output()).await {
            Ok(Ok(out)) => {
                let text = format!(
                    "{}\n{}",
                    String::from_utf8_lossy(&out.stdout).trim(),
                    String::from_utf8_lossy(&out.stderr).trim()
                );
                // Like SABnzbd, the last line is the summary
                let last = String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .map(str::trim)
                    .rfind(|l| !l.is_empty())
                    .map(|l| format!(": {}", l.chars().take(200).collect::<String>()))
                    .unwrap_or_default();
                let ok = out.status.success();
                let message = if ok {
                    format!("Script finished{last}")
                } else {
                    format!("Script failed ({}){last}", out.status)
                };
                (ok, message, tail(&text, 8000))
            }
            Ok(Err(e)) => (
                false,
                format!("{script} could not be run: {e}"),
                String::new(),
            ),
            Err(_) => (
                false,
                format!("The script ran for over {minutes} minutes and was stopped"),
                String::new(),
            ),
        };
        if let Ok(mut q) = self.queue.lock()
            && let Some(job) = q.get_mut(id)
        {
            log::info!("{}: script: {message}", job.name);
            job.post_log.push(PostStep {
                output: (!output.is_empty()).then_some(output),
                ..PostStep::new("script", message, ok)
            });
            job.dirty = true;
        }
        ok
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn long_output_keeps_its_end() {
        assert_eq!(tail("  abc\n", 10), "abc");
        assert_eq!(tail("aéz", 2), "z", "never inside a character");
    }

    #[test]
    fn a_category_can_replace_or_switch_off_the_script() {
        let mut cfg = UsenetConfig::default();
        assert_eq!(Usenet::script_for(&cfg, "tv"), None);
        cfg.post.script = "/all.sh".into();
        assert_eq!(Usenet::script_for(&cfg, "x").as_deref(), Some("/all.sh"));
        cfg.categories = vec![crate::config::models::UsenetCategory {
            name: "tv".into(),
            priority: Default::default(),
            folder: String::new(),
            script: "None".into(),
        }];
        assert_eq!(Usenet::script_for(&cfg, "tv"), None);
    }
}
