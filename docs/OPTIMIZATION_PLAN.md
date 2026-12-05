# Optimization and Hardening Plan

Findings from a review of the backend (`src-actix/`) and frontend (`src/`),
as of v1.3.3. The watch party sync rework landed separately and is not
repeated here. Phases are in priority order; each item names where the
problem is and the suggested fix.

## Phase 1 — Security and data loss

| Issue | Where | Fix |
|---|---|---|
| The `plex_user_token` cookie's user id is trusted without verifying the token. A cookie like `<adminId>:x:x` passes `require_admin`, and anyone can pose as another watch party user (including the host). | `settings/endpoints.rs:10`, `plex/client.rs::user_from_request` | Auth middleware that validates the token server-side (cached per token, short TTL) and puts a verified identity in request extensions. |
| Sonarr, Radarr, downloads, discover and media routes have no auth check. `get_json_as_user` falls back to the admin token when the cookie is missing. | `sonarr/`, `radarr/`, `downloads/`, `discover/`, `plex/media.rs`, `plex/client.rs` | Apply the middleware to the whole `/api` scope except auth/setup/status. Drop the admin-token fallback. |
| `transcode_proxy` and `stream_proxy` forward user-controlled paths with the admin token; `../` reaches any Plex endpoint. | `plex/media.rs` (`transcode_proxy`, `stream_proxy`) | Reject `..` and percent-encoded traversal; allow-list path prefixes. |
| Tokens leak into error JSON and logs: the Plex token goes in URL query strings, and reqwest errors include the URL. The health check logs it every 30s. Same for the TMDB `api_key`, the SABnzbd key and the NZBGet `user:pass@` URL. | `plex/client.rs`, `status_endpoints.rs`, `discover/tmdb.rs`, `downloads/mod.rs` | Send the token as the `X-Plex-Token` header. Format errors with `e.without_url()`. Never log full upstream URLs. |
| Saving settings wipes stored secrets: the forms send `""` when the field shows the masked placeholder, and the server replaces the whole struct. | `settings/endpoints.rs` (plex/sonarr/radarr/download clients); `SonarrSettings.tsx`, `RadarrSettings.tsx`, `DownloadClientSettings.tsx` | On the server, keep the existing secret when the incoming value is empty. |
| NZBGet with a username builds `http://u:p@host:6789:/jsonrpc` (invalid port), so fetch, pause and resume fail. | `downloads/nzbget.rs::build_api_url` | Use `.basic_auth()` like `status_endpoints.rs` does. |
| The YouTube stream endpoint is an unauthenticated proxy. | `discover/tmdb.rs` (youtube stream) | Require auth (covered by the middleware). |

## Phase 2 — Streaming and backend throughput

| Issue | Where | Fix |
|---|---|---|
| The direct-play proxy reads the whole upstream body into memory (`resp.bytes()`), so multi-GB files go into RAM. The 30s total client timeout also cuts long streams. | `plex/media.rs` (stream proxy), `plex/client.rs` (client builder) | `HttpResponse::build(..).streaming(resp.bytes_stream())`. Use `connect_timeout` plus a per-request timeout for API calls only. |
| HLS segments, images and BIF files are also fully buffered. | `plex/media.rs` | Stream them the same way. |
| Old transcode sessions are never stopped on quality, track or episode change, so Plex keeps transcoding until it times them out. | `plex/media.rs`, `VideoPlayer.tsx` (stream cleanup) | Add a stop endpoint for `/video/:/transcode/universal/stop` and call it from the player's stream cleanup. |
| A new `reqwest::Client` (pool + TLS) is built per request, including the 2s downloads poll. | `discover/tmdb.rs`, `downloads/*.rs`, `status_endpoints.rs`, `settings/endpoints.rs`, `auth/plex_auth.rs` | One shared client in `app_data`. |
| Download clients, pause/resume, health checks and TMDB trending's two requests run one after another; one dead client stalls the poll for its full timeout. | `downloads/mod.rs`, `status_endpoints.rs`, `discover/tmdb.rs` | `futures::future::join_all` / `tokio::join!`. |
| No response compression; hashed assets have no `Cache-Control`. A file without an extension panics on `unwrap()`, and a missing asset returns 500. | `lib.rs`, `asset_endpoint.rs` | `middleware::Compress`; `immutable, max-age=31536000` for hashed assets; return 404. |
| Library cards load full-resolution posters. | `plex/media.rs::get_thumb`, `MediaCard.tsx` | Route through `/photo/:/transcode` at card size. |
| Config writes are blocking and non-atomic while holding the global write lock; a crash mid-write corrupts the file, which then silently loads as defaults. | `config/mod.rs`, `settings/endpoints.rs` | Clone, release the lock, write temp + rename inside `spawn_blocking`. |
| The server token cache never evicts, and keeps revoked tokens. | `plex/client.rs` | TTL/LRU; invalidate on 401. |
| The YouTube stream's `Content-Length` comes from a different format than the one streamed, so responses get truncated or hang. | `discover/tmdb.rs` | Use the selected format for both, or omit the length. |

## Phase 3 — Frontend runtime

| Issue | Where | Fix |
|---|---|---|
| Dragging the seek bar seeks on every mousemove. Each seek cancels HLS loads, sends a timeline PUT and broadcasts a watch party seek. | `SeekBar.tsx`, `VideoPlayer.tsx::handleSeek` | Preview while dragging; seek once on release. |
| The whole player re-renders about 4 times a second on `timeupdate`; `PlayerControls` isn't memoized and gets fresh arrays and lambdas each render. | `VideoPlayer.tsx`, `PlayerControls.tsx` | `memo` children, `useMemo` stream lists, stable callbacks; push `currentTime` only to SeekBar and SkipButton. |
| The keyboard handler's effect deps miss `creditsActive`, `onNext`, `onPrevious`, `backPath`, so Escape during the credits overlay leaves the player. | `VideoPlayer.tsx` (keyboard shortcuts effect) | Read those through refs. |
| The AudioContext is kept for re-mounts but never closed, so each player visit leaks one. | `VideoPlayer.tsx` (Web Audio effect) | Close it in an unmount-only cleanup. |
| HeroCarousel calls a hook after an early return, and `items[current]` can go out of bounds when the list shrinks on refetch. | `HeroCarousel.tsx` | Move hooks above the return; clamp `current`. |
| Logout keeps the previous user's react-query cache. | `AuthProvider.tsx` (logout) | `queryClient.clear()`. |
| SeekBar hover creates a new blob URL per mouse pixel. | `SeekBar.tsx` | Cache blob URLs by thumbnail index. |
| CreditsOverlay calls `onPlayNext` inside a setState updater (runs twice under StrictMode). | `CreditsOverlay.tsx` | Move the side effect out of the updater. |

## Phase 4 — Network and bundle

| Issue | Where | Fix |
|---|---|---|
| The library page requests `size=100000` with a 30s staleTime and refetch-on-focus. | `Library.tsx` | Longer staleTime, no focus refetch, virtualization or pagination. |
| Every show page polls the Sonarr queue and `/downloads` every 2s, even when idle. | `EpisodeList.tsx` | Enable only with a Sonarr series id; poll every 5–10s only while the queue isn't empty. |
| The manual indexer search re-runs on window focus (staleTime 0, retry 1, 120s backend timeout). | `useDiscover.ts` | `staleTime: Infinity`, `refetchOnWindowFocus: false`, `retry: false`. |
| Metadata and the full episode list refetch every 120s during playback. | `usePlex.ts` | Disable the interval on the player route. |
| No route-level code splitting; hls.js, framer-motion, Setup and Calendar ship in the first bundle. | `main.tsx` | `React.lazy` per route, Player first. |

## Tooling gaps

- `eslint` itself is not in `devDependencies`, so `npx eslint src/` does not run from a clean install.
- There is no CI for `cargo test`, `cargo clippy` or `tsc`; the only workflow builds the Docker image.
- The Rust code is not `cargo fmt`-clean; formatting it is a separate, mechanical commit.
