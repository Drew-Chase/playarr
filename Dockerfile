# Stable, as the release workflow uses for the other builds
FROM rust:1-alpine AS builder
ARG TMDB_API_KEY
ARG OPENSUBTITLES_API_KEY
ARG VERSION=""
WORKDIR /build
COPY . .
RUN apk update

# Install Dependencies
RUN apk add --no-cache nodejs npm musl-dev pkgconfig openssl-dev openssl-libs-static
RUN npm i vite pnpm -g

# Install project dependencies (force clean install without prompts)
RUN pnpm i --no-frozen-lockfile --force
# Build the project
# This will build both the frontend and the backend
RUN pnpm run "build:frontend"
RUN if [ -n "$VERSION" ]; then awk -v v="$VERSION" '!done && /^version = /{print "version = \"" v "\""; done=1; next} 1' Cargo.toml > Cargo.toml.new && mv Cargo.toml.new Cargo.toml; fi
# Cargo.lock names the version too, and --locked fails when the two differ.
RUN if [ -n "$VERSION" ]; then sed -i "/^name = \"playarr\"\$/{n;s/^version = .*/version = \"$VERSION\"/;}" Cargo.lock; fi
# The image is headless, so it is built without the system tray (and the GTK libraries it needs).
RUN TMDB_API_KEY=${TMDB_API_KEY} OPENSUBTITLES_API_KEY=${OPENSUBTITLES_API_KEY} cargo build --locked --release --no-default-features
RUN strip target/release/playarr

FROM alpine:latest
ENV PLAYARR_PORT=3698
# config.toml lives here; mount a volume to keep it across container updates
ENV PLAYARR_CONFIG_DIR=/config
# Updates come as a new image, not by replacing the executable
ENV PLAYARR_CONTAINER=1
# The built-in Usenet downloader repairs with par2 (par2cmdline) and extracts with 7-Zip,
# which also reads RAR (UnRAR itself is not GPL-compatible, so it is never linked in).
# tzdata lets TZ set the time zone the downloader's schedule goes by.
RUN apk add --no-cache par2cmdline 7zip tzdata
RUN mkdir -p /app /config && chown 568:568 /config
COPY --from=builder /build/target/release/playarr /app/playarr
RUN chmod +x /app/playarr
WORKDIR /app
# Run unprivileged. 568 is the "apps" user on TrueNAS; any UID works as long
# as it can write to /config.
USER 568:568
VOLUME /config
EXPOSE 3698
# busybox wget ships with Alpine; /api/health never calls upstream services
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -q -O /dev/null "http://127.0.0.1:${PLAYARR_PORT}/api/health" || exit 1
CMD /app/playarr