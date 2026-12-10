//! The system tray icon for desktop builds: open Playarr in a browser, update it from the latest GitHub release,
//! restart it, or quit. The tray owns the main thread (macOS requires that) and the server runs on its own thread.
//!
//! Nothing here runs when Playarr is headless: `--headless`, `PLAYARR_HEADLESS=1`, or a Linux session with no display.

use std::sync::atomic::{AtomicBool, Ordering};

use color_eyre::eyre::Result;
use log::{error, info, warn};
use self_update::ReleaseStatus;
use self_update::backends::github::Update;
use tao::event::{Event, StartCause};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tokio::sync::oneshot;
use tray_icon::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem};
use tray_icon::{Icon, TrayIcon, TrayIconBuilder};

const APP_NAME: &str = "Playarr";
const REPO_OWNER: &str = "Drew-Chase";
const REPO_NAME: &str = "playarr";
const BIN_NAME: &str = "playarr";
const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");
const TRAY_ICON: &[u8] = include_bytes!("../packaging/icons/tray.png");

/// The release asset this build updates from. The names match `.github/workflows/release.yml`. Linux has a separate
/// desktop archive because the tray links against GTK, which a headless server may not have.
const ARCHIVE_PREFIX: &str = if cfg!(target_os = "linux") { "playarr-desktop-" } else { "playarr-" };
const ARCHIVE_EXTENSION: &str = if cfg!(windows) { ".zip" } else { ".tar.gz" };

/// Set while an update is being checked for or installed, so a second click does nothing.
static UPDATING: AtomicBool = AtomicBool::new(false);

enum UserEvent {
	Menu(MenuEvent),
	Update(UpdateOutcome),
	ServerStopped(std::result::Result<(), String>),
}

enum UpdateOutcome {
	Checking,
	Installing(String),
	Installed(String),
	UpToDate,
	Failed(String),
}

/// Whether to run without a tray icon.
pub fn headless() -> bool {
	let flag = std::env::args().skip(1).any(|arg| arg == "--headless");
	let env = std::env::var("PLAYARR_HEADLESS").is_ok_and(|value| matches!(value.as_str(), "1" | "true" | "yes"));
	flag || env || !display_available()
}

fn display_available() -> bool {
	if cfg!(target_os = "linux") {
		std::env::var_os("DISPLAY").is_some() || std::env::var_os("WAYLAND_DISPLAY").is_some()
	} else {
		true
	}
}

/// Runs the tray on this thread and `serve` on another. Quit and Restart resolve the receiver handed to `serve`; once
/// the server has stopped, Quit exits and Restart starts this executable again with the same arguments.
pub fn run<F>(url: String, serve: F) -> Result<()>
where
	F: FnOnce(oneshot::Receiver<()>) -> Result<()> + Send + 'static,
{
	#[cfg_attr(not(target_os = "macos"), allow(unused_mut))]
	let mut event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
	#[cfg(target_os = "macos")]
	{
		use tao::platform::macos::{ActivationPolicy, EventLoopExtMacOS};
		// A menu-bar-only app: no Dock icon and no app menu.
		event_loop.set_activation_policy(ActivationPolicy::Accessory);
	}

	let proxy = event_loop.create_proxy();
	let (shutdown_tx, shutdown_rx) = oneshot::channel();
	let server_proxy = proxy.clone();
	std::thread::Builder::new().name("playarr-server".into()).spawn(move || {
		let outcome = serve(shutdown_rx).map_err(|error| format!("{error:#}"));
		let _ = server_proxy.send_event(UserEvent::ServerStopped(outcome));
	})?;
	let menu_proxy = proxy.clone();
	MenuEvent::set_event_handler(Some(move |event| {
		let _ = menu_proxy.send_event(UserEvent::Menu(event));
	}));

	let mut shutdown_tx = Some(shutdown_tx);
	let mut restart_requested = false;
	let mut tray: Option<(TrayIcon, Items)> = None;

	event_loop.run(move |event, _, control_flow| {
		*control_flow = ControlFlow::Wait;
		match event {
			Event::NewEvents(StartCause::Init) => match build_tray(&url) {
				Ok(built) => tray = Some(built),
				Err(error) => error!("Failed to create the system tray icon: {error:#}"),
			},
			Event::UserEvent(UserEvent::Menu(event)) => {
				let Some((_, items)) = &tray else { return };
				if event.id == *items.open.id() {
					if let Err(error) = open::that(&url) {
						error!("Failed to open {url} in a browser: {error}");
					}
				} else if event.id == *items.update.id() {
					start_update(proxy.clone());
				} else if event.id == *items.restart.id() {
					restart_requested = true;
					stop_server(&mut shutdown_tx);
				} else if event.id == *items.quit.id() {
					stop_server(&mut shutdown_tx);
				}
			}
			Event::UserEvent(UserEvent::Update(outcome)) => {
				let Some((_, items)) = &tray else { return };
				match outcome {
					UpdateOutcome::Checking => {
						items.update.set_enabled(false);
						items.update.set_text("Checking for updates…");
					}
					UpdateOutcome::Installing(version) => items.update.set_text(format!("Installing v{version}…")),
					UpdateOutcome::Installed(version) => {
						info!("Updated to v{version}, restarting");
						items.update.set_text(format!("Restarting into v{version}…"));
						restart_requested = true;
						stop_server(&mut shutdown_tx);
					}
					UpdateOutcome::UpToDate => {
						items.update.set_enabled(true);
						items.update.set_text(format!("Up to date (v{CURRENT_VERSION})"));
					}
					UpdateOutcome::Failed(message) => {
						error!("Update failed: {message}");
						items.update.set_enabled(true);
						items.update.set_text("Update failed, try again");
					}
				}
			}
			Event::UserEvent(UserEvent::ServerStopped(outcome)) => {
				tray.take();
				if let Err(error) = outcome {
					error!("Server stopped with an error: {error}");
					std::process::exit(1);
				}
				if restart_requested {
					// Replaces this process on Unix; spawns the new one and exits on Windows.
					let Err(error) = self_update::restart::restart();
					error!("Failed to restart: {error}");
					std::process::exit(1);
				}
				*control_flow = ControlFlow::Exit;
			}
			_ => {}
		}
	})
}

struct Items {
	open: MenuItem,
	update: MenuItem,
	restart: MenuItem,
	quit: MenuItem,
}

fn build_tray(url: &str) -> Result<(TrayIcon, Items)> {
	let status = MenuItem::new(format!("{APP_NAME} v{CURRENT_VERSION} at {url}"), false, None);
	let items = Items {
		open: MenuItem::new(format!("Open {APP_NAME}"), true, None),
		update: MenuItem::new("Check for Updates", true, None),
		restart: MenuItem::new("Restart", true, None),
		quit: MenuItem::new("Quit", true, None),
	};
	let menu = Menu::new();
	menu.append(&status)?;
	menu.append(&PredefinedMenuItem::separator())?;
	menu.append(&items.open)?;
	menu.append(&items.update)?;
	menu.append(&items.restart)?;
	menu.append(&PredefinedMenuItem::separator())?;
	menu.append(&items.quit)?;
	let tray = TrayIconBuilder::new()
		.with_menu(Box::new(menu))
		.with_tooltip(APP_NAME)
		.with_icon(icon()?)
		.build()?;
	Ok((tray, items))
}

fn stop_server(shutdown_tx: &mut Option<oneshot::Sender<()>>) {
	if let Some(tx) = shutdown_tx.take() {
		let _ = tx.send(());
	}
}

fn icon() -> Result<Icon> {
	let mut reader = png::Decoder::new(std::io::Cursor::new(TRAY_ICON)).read_info()?;
	let mut pixels = vec![0; reader.output_buffer_size().unwrap_or_default()];
	let frame = reader.next_frame(&mut pixels)?;
	pixels.truncate(frame.buffer_size());
	if frame.color_type != png::ColorType::Rgba || frame.bit_depth != png::BitDepth::Eight {
		color_eyre::eyre::bail!("the tray icon must be an 8-bit RGBA PNG");
	}
	Ok(Icon::from_rgba(pixels, frame.width, frame.height)?)
}

/// Checks for a newer release and installs it on a background thread, reporting each step to the tray.
fn start_update(proxy: EventLoopProxy<UserEvent>) {
	if UPDATING.swap(true, Ordering::AcqRel) {
		return;
	}
	let _ = proxy.send_event(UserEvent::Update(UpdateOutcome::Checking));
	let spawned = std::thread::Builder::new().name("playarr-update".into()).spawn({
		let proxy = proxy.clone();
		move || {
			let outcome = update(&proxy).unwrap_or_else(|error| UpdateOutcome::Failed(format!("{error:#}")));
			if !matches!(outcome, UpdateOutcome::Installed(_)) {
				UPDATING.store(false, Ordering::Release);
			}
			let _ = proxy.send_event(UserEvent::Update(outcome));
		}
	});
	if let Err(error) = spawned {
		UPDATING.store(false, Ordering::Release);
		let _ = proxy.send_event(UserEvent::Update(UpdateOutcome::Failed(error.to_string())));
	}
}

fn update(proxy: &EventLoopProxy<UserEvent>) -> Result<UpdateOutcome> {
	let archive = format!("{ARCHIVE_PREFIX}{}{ARCHIVE_EXTENSION}", self_update::get_target());
	let updater = Update::configure()
		.repo_owner(REPO_OWNER)
		.repo_name(REPO_NAME)
		.bin_name(BIN_NAME)
		.asset_identifier(&archive)
		.current_version(CURRENT_VERSION)
		.show_download_progress(false)
		.show_output(false)
		.no_confirm(true)
		.build()?;

	let releases = match updater.get_latest_release() {
		Ok(releases) => releases,
		Err(self_update::errors::Error::NotFound { .. }) => return Ok(UpdateOutcome::UpToDate),
		Err(error) => return Err(error.into()),
	};
	if !releases.is_update_available()? {
		return Ok(UpdateOutcome::UpToDate);
	}
	if let Some(latest) = releases.latest() {
		let _ = proxy.send_event(UserEvent::Update(UpdateOutcome::Installing(latest.version().to_owned())));
	}
	Ok(match updater.update_extended()? {
		ReleaseStatus::Updated(release) => UpdateOutcome::Installed(release.version().to_owned()),
		_ => {
			warn!("A newer release was listed but nothing was installed (asset {archive})");
			UpdateOutcome::UpToDate
		}
	})
}

/// A release build on Windows has no console of its own (see `main.rs`). When started from a terminal, attach to that
/// terminal's console so log output still shows there.
#[cfg(windows)]
pub fn attach_parent_console() {
	use windows_sys::Win32::System::Console::{ATTACH_PARENT_PROCESS, AttachConsole};
	// SAFETY: AttachConsole takes a process id and has no pointer arguments; failure (no parent console) is harmless.
	unsafe {
		AttachConsole(ATTACH_PARENT_PROCESS);
	}
}
