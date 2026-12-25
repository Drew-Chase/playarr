#!/usr/bin/env just --justfile

set windows-shell := ["powershell.exe", "-NoLogo", "-NoProfile", "-Command"]

bin_name := "playarr"
dist_dir := "target/dist"
image := "playarr:dev"

# Keys are read from your environment. TMDB_API_KEY is compiled in (`env!` in
# src-actix/discover/tmdb.rs): without it builds still succeed, but Discover
# pages will not load.
export TMDB_API_KEY := env("TMDB_API_KEY", "")
export OPENSUBTITLES_API_KEY := env("OPENSUBTITLES_API_KEY", "")

# Debug builds start Vite themselves in apps/web (vite-actix looks `vite` up on
# PATH), so put the workspace's own Vite first.
export PATH := justfile_directory() / "node_modules" / ".bin" + (if os_family() == "windows" { ";" } else { ":" }) + env("PATH")

@default:
    just --list

# ── Setup ─────────────────────────────────────────────────────────────────────

# Install the dependencies of every app and package in the pnpm workspace
install:
    pnpm install

# Install the cargo tools the recipes use (cargo-watch for `just watch`)
setup: install
    cargo install cargo-watch --locked

# ── Development ───────────────────────────────────────────────────────────────

# Run the dev server: backend on :8080, Vite with hot reload on :3000 (or the next free port)
dev:
    cargo run --bin {{ bin_name }}

# Like `dev`, but rebuild and restart the backend when Rust code changes (frontend changes hot-reload through Vite)
watch:
    cargo watch --why --watch src-actix --watch Cargo.toml --watch Cargo.lock --exec "run --bin {{ bin_name }}"

# Run the frontend alone on :3000 (API calls need a backend on :8080)
frontend:
    pnpm --filter @playarr/web exec vite

# Run an optimized build locally, serving the bundled frontend (builds the frontend first)
run-release: build-frontend
    cargo run --release --bin {{ bin_name }}

# ── Checks ────────────────────────────────────────────────────────────────────

# Type-check the backend and the frontend
check:
    cargo check --all-targets
    just apps-check

# Lint the backend (clippy) and type-check the frontend
lint:
    cargo clippy --all-targets
    just apps-check

# Type-check every app and package in the workspace (apps/*, packages/*)
apps-check:
    pnpm run typecheck

# Start the Expo app (apps/mobile) for a phone, an emulator or the browser
mobile *args:
    pnpm --filter @playarr/mobile exec expo start {{ args }}

# The Android TV app (apps/android-tv): just tv (Metro), just tv prebuild, just tv android (build and install), just tv launch (open it on Metro, starting the TV emulator if nothing is connected)
tv *args="start":
    pnpm --filter @playarr/android-tv run {{ args }}

# Build the TV app and run it on a real TV over the network (no emulator): just tv-device 192.168.1.50. Turn on debugging on the TV first (apps/android-tv/README.md)
tv-device address *args:
    pnpm --filter @playarr/android-tv run device {{ address }} {{ args }}

# Run the backend tests (upstream services are mocked with wiremock)
test *args:
    cargo test {{ args }}

# Run backend tests again whenever Rust code changes
test-watch:
    cargo watch --watch src-actix --watch Cargo.toml --exec test

# Everything to run before pushing: lint, tests and a frontend build
ci: lint test build-frontend

# ── Builds ────────────────────────────────────────────────────────────────────

# Build the frontend into target/wwwroot (the release binary embeds it)
build-frontend:
    pnpm run build:frontend

# Build the release binary with the system tray, then zip it into target/dist
build: build-frontend
    cargo build --release --bin {{ bin_name }}
    just _package

# Build the release binary without the system tray, as the Docker image and Linux servers use
build-headless: build-frontend
    cargo build --release --no-default-features --bin {{ bin_name }}

[private]
[windows]
_package:
    if (!(Test-Path "{{ dist_dir }}")) { New-Item -ItemType Directory -Path "{{ dist_dir }}" | Out-Null }
    $staging = "{{ dist_dir }}/_staging"; \
    if (Test-Path $staging) { Remove-Item $staging -Recurse -Force }; \
    New-Item -ItemType Directory -Path $staging | Out-Null; \
    Copy-Item "target/release/{{ bin_name }}.exe" $staging; \
    $zip = "{{ dist_dir }}/{{ bin_name }}-{{ os() }}-{{ arch() }}.zip"; \
    if (Test-Path $zip) { Remove-Item $zip -Force }; \
    Compress-Archive -Path "$staging/*" -DestinationPath $zip; \
    Remove-Item $staging -Recurse -Force; \
    Write-Host "Packaged: $zip"

[private]
[unix]
_package:
    rm -rf "{{ dist_dir }}/_staging"
    mkdir -p "{{ dist_dir }}/_staging"
    cp "target/release/{{ bin_name }}" "{{ dist_dir }}/_staging/"
    rm -f "{{ dist_dir }}/{{ bin_name }}-{{ os() }}-{{ arch() }}.zip"
    cd "{{ dist_dir }}/_staging" && zip -r "../{{ bin_name }}-{{ os() }}-{{ arch() }}.zip" .
    rm -rf "{{ dist_dir }}/_staging"
    @echo "Packaged: {{ dist_dir }}/{{ bin_name }}-{{ os() }}-{{ arch() }}.zip"

# ── Docker ────────────────────────────────────────────────────────────────────

# Build the Docker image locally (tagged playarr:dev), passing the keys from your environment
docker-build:
    docker build --build-arg TMDB_API_KEY --build-arg OPENSUBTITLES_API_KEY -t {{ image }} .

# Run the local image on :3698, keeping config in the playarr-config volume
docker-run:
    docker run --rm -it -p 3698:3698 -v playarr-config:/config --name playarr-dev {{ image }}

# ── Housekeeping ──────────────────────────────────────────────────────────────

# Remove build output (target/, including the bundled frontend and target/dist)
clean:
    cargo clean

# Show outdated frontend and backend dependencies
outdated:
    -pnpm outdated
    cargo update --dry-run
