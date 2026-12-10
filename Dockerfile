FROM rust:1.90-alpine AS builder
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
# The image is headless, so it is built without the system tray (and the GTK libraries it needs).
RUN TMDB_API_KEY=${TMDB_API_KEY} OPENSUBTITLES_API_KEY=${OPENSUBTITLES_API_KEY} cargo build --release --no-default-features
RUN strip target/release/playarr

FROM alpine:latest
ENV PLAYARR_PORT=3698
RUN mkdir -p /app
COPY --from=builder /build/target/release/playarr /app/playarr
RUN chmod +x /app/playarr
WORKDIR /app
EXPOSE 3698
CMD /app/playarr