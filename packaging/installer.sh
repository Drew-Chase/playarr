#!/bin/sh
# Installs the latest Playarr release on Linux.
#
#   curl -fsSL https://github.com/Drew-Chase/playarr/releases/latest/download/installer.sh | sh
#
# On a desktop (a graphical session is running) it installs the build with the system tray icon into ~/.local/bin,
# adds a menu entry, and starts Playarr when you sign in. On a server (no display) it installs the headless build
# into /usr/local/bin and, with PLAYARR_SERVICE=1, runs it as the "playarr" systemd service.
#
# Running it again updates an existing install.
#
# Environment overrides:
#   PLAYARR_VERSION=v1.2.3  release tag to install (default: the latest release)
#   PLAYARR_DESKTOP=0|1     force the headless (0) or tray (1) build instead of detecting a display
#   PLAYARR_PREFIX=<dir>    where the playarr command goes (default: ~/.local/bin desktop, /usr/local/bin headless)
#   PLAYARR_SERVICE=1       headless: install and start a systemd service running as the "playarr" user
#   PLAYARR_PORT=<port>     with PLAYARR_SERVICE=1: the port the service listens on (default 8080)
#   PLAYARR_NO_AUTOSTART=1  desktop: do not start Playarr when you sign in
#   PLAYARR_NO_MENU=1       desktop: do not add a menu entry

set -eu

REPO="Drew-Chase/playarr"
VERSION="${PLAYARR_VERSION:-latest}"
APP_ID="playarr"
SERVICE_HOME=/var/lib/playarr

die() {
	printf 'error: %s\n' "$*" >&2
	exit 1
}

[ "$(uname -s)" = Linux ] || die "this installer is for Linux. On macOS use the .dmg and on Windows the setup .exe from https://github.com/$REPO/releases"

case "$(uname -m)" in
	x86_64 | amd64) TARGET=x86_64-unknown-linux-gnu ;;
	aarch64 | arm64) TARGET=aarch64-unknown-linux-gnu ;;
	*) die "unsupported architecture: $(uname -m)" ;;
esac

if [ -n "${PLAYARR_DESKTOP:-}" ]; then
	DESKTOP="$PLAYARR_DESKTOP"
elif [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; then
	DESKTOP=1
else
	DESKTOP=0
fi
SERVICE="${PLAYARR_SERVICE:-0}"
[ "$DESKTOP" = 1 ] && [ "$SERVICE" = 1 ] && die "PLAYARR_SERVICE=1 is for the headless build; set PLAYARR_DESKTOP=0 as well"

if [ "$DESKTOP" = 1 ]; then
	ARCHIVE="playarr-desktop-$TARGET.tar.gz"
	PREFIX="${PLAYARR_PREFIX:-$HOME/.local/bin}"
else
	ARCHIVE="playarr-$TARGET.tar.gz"
	PREFIX="${PLAYARR_PREFIX:-/usr/local/bin}"
fi

if [ "$VERSION" = latest ]; then
	BASE="https://github.com/$REPO/releases/latest/download"
else
	BASE="https://github.com/$REPO/releases/download/$VERSION"
fi

command -v curl >/dev/null 2>&1 || die "curl is required"
command -v tar >/dev/null 2>&1 || die "tar is required"

sha256() {
	if command -v sha256sum >/dev/null 2>&1; then
		sha256sum "$1" | cut -d' ' -f1
	else
		shasum -a 256 "$1" | cut -d' ' -f1
	fi
}

# Root is only needed for a prefix the user cannot write to, and for the service.
SUDO=""
need_root() {
	if [ "$(id -u)" -ne 0 ]; then
		command -v sudo >/dev/null 2>&1 || die "run as root or install sudo"
		SUDO=sudo
	fi
}
mkdir -p "$PREFIX" 2>/dev/null || true
if [ "$SERVICE" = 1 ] || [ ! -w "$PREFIX" ]; then
	need_root
fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

printf 'Downloading %s\n' "$ARCHIVE"
curl -fsSL -o "$TMP/$ARCHIVE" "$BASE/$ARCHIVE" || die "could not download $BASE/$ARCHIVE"
curl -fsSL -o "$TMP/SHA256SUMS" "$BASE/SHA256SUMS" || die "could not download the checksums"
EXPECTED=$(awk -v file="$ARCHIVE" '{ name = $2; sub(/^\*/, "", name); if (name == file) { print $1; exit } }' "$TMP/SHA256SUMS")
[ -n "$EXPECTED" ] || die "no checksum published for $ARCHIVE"
[ "$(sha256 "$TMP/$ARCHIVE")" = "$EXPECTED" ] || die "checksum mismatch for $ARCHIVE"
tar -xzf "$TMP/$ARCHIVE" -C "$TMP"
[ -f "$TMP/playarr" ] || die "the archive does not contain playarr"

# Stop a running desktop copy so its file can be replaced.
if [ "$DESKTOP" = 1 ] && command -v pkill >/dev/null 2>&1; then
	pkill -x playarr 2>/dev/null && sleep 1 || true
fi

$SUDO mkdir -p "$PREFIX"
$SUDO install -m 0755 "$TMP/playarr" "$PREFIX/playarr"
printf 'Installed playarr to %s\n' "$PREFIX/playarr"

if [ "$DESKTOP" = 1 ]; then
	DATA_DIR="${XDG_DATA_HOME:-$HOME/.local/share}"
	CONFIG_DIR="${XDG_CONFIG_HOME:-$HOME/.config}"
	ICON_DIR="$DATA_DIR/icons/hicolor/512x512/apps"
	ICON="$APP_ID"
	TAG="$VERSION"
	[ "$TAG" = latest ] && TAG=master
	mkdir -p "$ICON_DIR"
	if curl -fsSL -o "$TMP/icon.png" "https://raw.githubusercontent.com/$REPO/$TAG/packaging/icons/icon.png" 2>/dev/null && [ -s "$TMP/icon.png" ]; then
		install -m 0644 "$TMP/icon.png" "$ICON_DIR/$APP_ID.png"
	else
		ICON=video-display
	fi

	entry() {
		cat <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Playarr
GenericName=Media Dashboard
Comment=Self-hosted dashboard for Plex, Sonarr, Radarr and download clients
Exec="$PREFIX/playarr"
Icon=$ICON
Terminal=false
Categories=AudioVideo;Video;Network;
StartupNotify=false
EOF
	}

	if [ -z "${PLAYARR_NO_MENU:-}" ]; then
		mkdir -p "$DATA_DIR/applications"
		entry >"$DATA_DIR/applications/$APP_ID.desktop"
		command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$DATA_DIR/applications" >/dev/null 2>&1 || true
		printf 'Added the menu entry %s\n' "$DATA_DIR/applications/$APP_ID.desktop"
	fi
	if [ -z "${PLAYARR_NO_AUTOSTART:-}" ]; then
		mkdir -p "$CONFIG_DIR/autostart"
		entry >"$CONFIG_DIR/autostart/$APP_ID.desktop"
		printf 'Playarr will start when you sign in (%s)\n' "$CONFIG_DIR/autostart/$APP_ID.desktop"
	fi

	# Start it now, detached from this shell, so the tray icon appears.
	nohup "$PREFIX/playarr" >/dev/null 2>&1 &
	printf 'Started Playarr; look for its icon in the system tray.\n'
elif [ "$SERVICE" = 1 ]; then
	command -v systemctl >/dev/null 2>&1 || die "systemctl not found"
	id playarr >/dev/null 2>&1 \
		|| $SUDO useradd --system --user-group --home-dir "$SERVICE_HOME" --shell /usr/sbin/nologin playarr
	$SUDO install -d -m 0750 -o playarr -g playarr "$SERVICE_HOME"
	cat >"$TMP/playarr.service" <<EOF
[Unit]
Description=Playarr media dashboard
Documentation=https://github.com/$REPO
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=playarr
Group=playarr
Environment=HOME=$SERVICE_HOME
Environment=PLAYARR_PORT=${PLAYARR_PORT:-8080}
WorkingDirectory=$SERVICE_HOME
ExecStart=$PREFIX/playarr --headless
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full

[Install]
WantedBy=multi-user.target
EOF
	$SUDO install -m 0644 "$TMP/playarr.service" /etc/systemd/system/playarr.service
	$SUDO systemctl daemon-reload
	$SUDO systemctl enable playarr.service >/dev/null
	$SUDO systemctl restart playarr.service
	printf 'The playarr service is running on port %s (config in %s/.config/playarr)\n' "${PLAYARR_PORT:-8080}" "$SERVICE_HOME"
else
	printf 'Run "playarr" to start it (it listens on port 8080; set PLAYARR_PORT to change that).\n'
	printf 'To run it as a service instead, re-run with PLAYARR_SERVICE=1.\n'
fi

case ":$PATH:" in
	*":$PREFIX:"*) ;;
	*) printf 'Add %s to your PATH to run playarr from a terminal.\n' "$PREFIX" ;;
esac
