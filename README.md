# Playarr

A self-hosted media dashboard that unifies Plex, Sonarr, Radarr, TMDB, and popular download clients into a single interface. Built with a Rust backend and React frontend.

## Features

- **Plex Integration** — Browse libraries, view metadata, continue watching, on deck, and recently added content
- **Video Player** — HLS.js-based player with direct/transcoded stream support, subtitle & audio track selection, and keyboard shortcuts
- **Discovery** — TMDB-powered trending, upcoming, and recently released content
- **Download Management** — Unified view across SABnzbd, NZBGet, qBittorrent, and Transmission with real-time progress
- **Watch Party** — WebSocket-synchronized playback rooms with play/pause/seek sync and episode queues
- **Sonarr & Radarr** — Proxy endpoints for managing TV series and movies
- **Plex PIN Auth** — Secure authentication via Plex's PIN-based OAuth flow

## Tech Stack

| Layer         | Technology                                       |
|---------------|--------------------------------------------------|
| Backend       | Rust (2024 edition), Actix-web, Tokio, Reqwest   |
| Frontend      | React 18, TypeScript, Vite, Tailwind CSS, HeroUI |
| Data Fetching | @tanstack/react-query                            |
| Video         | HLS.js                                           |
| Animations    | Framer Motion                                    |
| State         | DashMap (watch party rooms), TOML config on disk |

## Install

Download the latest build from the [releases page](https://github.com/Drew-Chase/playarr/releases/latest):

- **Windows**: run `playarr-<version>-windows-x64-setup.exe`.
- **macOS**: open `playarr-<version>-macos-arm64.dmg` (Apple silicon) or `-x64.dmg` (Intel) and drag Playarr to Applications.
- **Linux**:

  ```bash
  curl -fsSL https://github.com/Drew-Chase/playarr/releases/latest/download/installer.sh | sh
  ```

  On a desktop this installs the tray build into `~/.local/bin` and starts it at sign-in. On a server (no display) it installs the headless build into `/usr/local/bin`; add `PLAYARR_SERVICE=1` (`... | PLAYARR_SERVICE=1 sh`) to run it as a systemd service. See the top of [`packaging/installer.sh`](packaging/installer.sh) for every option.
- **Updates**: Playarr looks for new releases twice a day. Server › Updates shows what changed and, for the Windows, macOS and writable Linux installs, installs the release and restarts. A Linux service updates by running the installer again, Docker by pulling the new image.
- **Android** (phone and TV): download `playarr-<version>-android.apk` (phone) or `playarr-<version>-android-tv.apk` (Android TV, Google TV) from the release and open it on the device, or `adb install` it. Allow installs from your browser or file manager when asked.
- **iPhone and iPad**: `playarr-<version>-ios.ipa` is unsigned, because there is no Apple signing yet. Sideload it with [AltStore](https://altstore.io), SideStore or Sideloadly, which sign it with your own Apple ID (a free Apple ID needs a re-sign every 7 days). It is built on a best-effort basis, so a release may not carry one. Push notifications need a properly signed build.
- **Docker**: `docker run -p 3698:3698 -v playarr-config:/config ghcr.io/drew-chase/playarr:latest`

  The image runs as UID/GID 568 and keeps `config.toml` in `/config`. With a host folder instead of a named volume, make it writable by that user (`chown 568:568 /path/to/config`), or pick another user with `--user`. Images before 2.1.0 ran as root and kept the config in `/root/.config/playarr`; to upgrade, copy `config.toml` from there into the new volume.

On Windows, macOS and Linux desktops Playarr shows a system tray icon with **Open Playarr**, **Check for Updates**, **Restart** and **Quit**. Run with `--headless` (or `PLAYARR_HEADLESS=1`) to skip the tray; Linux skips it automatically when there is no display.

### Releasing

Push a tag such as `v1.7.0`. The [Release workflow](.github/workflows/release.yml) builds every platform, pushes the Docker image and publishes a GitHub release with the artifacts and an empty changelog. A tag with a `-` (`v1.7.0-beta.1`) becomes a prerelease and leaves `latest` alone.

## Prerequisites

- [Rust](https://rustup.rs/) (latest stable, edition 2024)
- [Node.js](https://nodejs.org/) (v18+)
- [pnpm](https://pnpm.io/)
- A running [Plex Media Server](https://www.plex.tv/)

## Getting Started

### Install dependencies

```bash
pnpm install
```

### Development

```bash
pnpm dev
```

This runs `cargo run`, which starts the Actix backend on port **8080** and automatically launches the Vite dev server on port **3000** with HMR.

### Production build

```bash
pnpm build
```

This compiles the TypeScript frontend with Vite (output to `target/wwwroot`) and builds an optimized Rust binary.

### Run the production binary

```bash
./target/release/playarr
```

The server starts on `http://0.0.0.0:8080` and serves the bundled frontend.

## Configuration

On first launch, Playarr creates a config file at:

- **Windows**: `%APPDATA%/playarr/config.toml`
- **Linux/macOS**: `~/.config/playarr/config.toml`
- **Docker**: `/config/config.toml`

Set `PLAYARR_CONFIG_DIR` to keep `config.toml` in another directory.

All services can be configured through the **Settings** page in the UI:

| Service          | Required | Purpose                                      |
|------------------|----------|----------------------------------------------|
| Plex             | Yes      | Media server — libraries, playback, metadata |
| Sonarr           | No       | TV series management                         |
| Radarr           | No       | Movie management                             |
| TMDB             | No       | Trending & discovery content                 |
| Download clients | No       | SABnzbd, NZBGet, qBittorrent, Transmission   |

## API

All backend endpoints are scoped under `/api/*`. The frontend proxies requests through Vite in development and serves them directly from Actix in production.

## License

GPL-3.0-or-later
