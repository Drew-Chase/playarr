// A release desktop build is a tray app, so Windows should not open a console window for it. Started from a terminal,
// it attaches to that terminal's console instead (see `tray::attach_parent_console`).
#![cfg_attr(all(windows, feature = "tray", not(debug_assertions)), windows_subsystem = "windows")]

fn main() -> color_eyre::eyre::Result<()> {
	playarr_lib::main()
}
