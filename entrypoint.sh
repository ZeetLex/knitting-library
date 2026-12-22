#!/bin/sh
# entrypoint.sh — single-process: uvicorn serves both API and React frontend
# No nginx. Set PUID/PGID to own the data and run the server as that account.

# Match Python's unset/blank defaults and validate before any filesystem changes.
KNITTING_DATA_DIR=$(printf '%s' "${KNITTING_DATA_DIR:-}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
KNITTING_LOG_DIR=$(printf '%s' "${KNITTING_LOG_DIR:-}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
KNITTING_STATIC_DIR=$(printf '%s' "${KNITTING_STATIC_DIR:-}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
export KNITTING_DATA_DIR="${KNITTING_DATA_DIR:-/data}"
export KNITTING_LOG_DIR="${KNITTING_LOG_DIR:-/logs}"
export KNITTING_STATIC_DIR="${KNITTING_STATIC_DIR:-/app/frontend/build}"
for name in KNITTING_DATA_DIR KNITTING_LOG_DIR KNITTING_STATIC_DIR; do
    case "$name" in
        KNITTING_DATA_DIR) directory=$KNITTING_DATA_DIR ;;
        KNITTING_LOG_DIR) directory=$KNITTING_LOG_DIR ;;
        KNITTING_STATIC_DIR) directory=$KNITTING_STATIC_DIR ;;
    esac
    case "$directory" in
        /*) ;;
        *) echo "$name must be an absolute path (received $directory)" >&2; exit 1 ;;
    esac
done

# ── Set up configured data and log directories ────────────────────────────────
mkdir -p "$KNITTING_DATA_DIR/recipes" "$KNITTING_DATA_DIR/yarns" "$KNITTING_LOG_DIR" || exit 1
chmod 777 "$KNITTING_LOG_DIR" 2>/dev/null || true

# If running as root, chown data to PUID:PGID so host sees correct ownership
if [ "$(id -u)" = "0" ]; then
    PUID=${PUID:-0}
    PGID=${PGID:-0}
    if [ "$PUID" != "0" ]; then
        chown -R "${PUID}:${PGID}" "$KNITTING_DATA_DIR" "$KNITTING_LOG_DIR" 2>/dev/null || true
    fi
fi

# ── Log rotation ──────────────────────────────────────────────────────────────
rotate_log() {
    log="$1"; max_bytes=10485760
    if [ -f "$log" ] && [ "$(wc -c < "$log")" -gt "$max_bytes" ]; then
        for i in 4 3 2 1; do [ -f "${log}.${i}" ] && mv "${log}.${i}" "${log}.$((i+1))"; done
        mv "$log" "${log}.1"
    fi
}
rotate_log "$KNITTING_LOG_DIR/uvicorn.log"
touch "$KNITTING_LOG_DIR/uvicorn.log" || exit 1

log_supervisor() {
    line="$(date '+%Y-%m-%d %H:%M:%S') $1"
    echo "$line" | tee -a "$KNITTING_LOG_DIR/supervisord.log"
}

log_supervisor "INFO  container started (uid=$(id -u) gid=$(id -g))"

# Mirror uvicorn's persistent log file to container stdout so `docker logs`
# works while the admin UI reads the same configured file.
tail -n 0 -F "$KNITTING_LOG_DIR/uvicorn.log" &
TAIL_PID=$!

# ── Choose the account uvicorn runs as ────────────────────────────────────────
# Started as root with a non-zero PUID, the server drops to PUID:PGID. Storage
# that refuses the new owner (some network shares ignore chown) keeps the
# previous behaviour of running as root, with a warning, instead of failing.
RUN_AS=""
if [ "$(id -u)" = "0" ] && [ "$PUID" != "0" ]; then
    RUN_AS="${PUID}:${PGID}"
    chown "$RUN_AS" "$KNITTING_LOG_DIR/uvicorn.log" 2>/dev/null || true
    if ! su-exec "$RUN_AS" sh -c '
        for target in "$1" "$1/recipes" "$1/yarns" "$2"; do [ -w "$target" ] || exit 1; done
        for file in "$1/recipes.db" "$1/recipes.db-wal" "$1/recipes.db-shm" "$2/auth.log"; do
            [ ! -e "$file" ] || [ -w "$file" ] || exit 1
        done' _ "$KNITTING_DATA_DIR" "$KNITTING_LOG_DIR"; then
        log_supervisor "WARN  PUID $PUID cannot write $KNITTING_DATA_DIR or $KNITTING_LOG_DIR; running as root instead"
        RUN_AS=""
    fi
fi

if [ -n "$RUN_AS" ]; then
    # A secret file mounted for root only gets a private copy the server can read.
    if [ -n "${KNITTING_ADMIN_PASSWORD_FILE:-}" ] && [ -f "$KNITTING_ADMIN_PASSWORD_FILE" ] \
        && ! su-exec "$RUN_AS" test -r "$KNITTING_ADMIN_PASSWORD_FILE"; then
        password_copy=$(mktemp /tmp/knitting-admin-password.XXXXXX) \
            && cat "$KNITTING_ADMIN_PASSWORD_FILE" > "$password_copy" \
            && chown "$RUN_AS" "$password_copy" && chmod 400 "$password_copy" \
            && export KNITTING_ADMIN_PASSWORD_FILE="$password_copy"
    fi
    # Python and its libraries may look for a writable home directory.
    export HOME=/tmp/knitting-home
    mkdir -p "$HOME" && chown "$RUN_AS" "$HOME" && chmod 700 "$HOME"
fi

start_uvicorn() {
    cd /app/backend || exit 1
    if [ -n "$RUN_AS" ]; then
        su-exec "$RUN_AS" uvicorn main:app --host 0.0.0.0 --port 8080 --access-log >> "$KNITTING_LOG_DIR/uvicorn.log" 2>&1 &
    else
        uvicorn main:app --host 0.0.0.0 --port 8080 --access-log >> "$KNITTING_LOG_DIR/uvicorn.log" 2>&1 &
    fi
    UVICORN_PID=$!
}

# ── Start uvicorn (serves React frontend + API on port 8080) ──────────────────
start_uvicorn
log_supervisor "INFO  uvicorn started (pid $UVICORN_PID, user ${RUN_AS:-$(id -u):$(id -g)})"

# ── Graceful shutdown ─────────────────────────────────────────────────────────
shutdown() {
    log_supervisor "INFO  shutting down..."
    kill "$UVICORN_PID" 2>/dev/null
    kill "$TAIL_PID" 2>/dev/null
    wait; exit 0
}
trap shutdown TERM INT

# ── Watchdog ──────────────────────────────────────────────────────────────────
while true; do
    if ! kill -0 "$UVICORN_PID" 2>/dev/null; then
        log_supervisor "WARN  uvicorn exited — restarting"
        rotate_log "$KNITTING_LOG_DIR/uvicorn.log"
        touch "$KNITTING_LOG_DIR/uvicorn.log"
        [ -z "$RUN_AS" ] || chown "$RUN_AS" "$KNITTING_LOG_DIR/uvicorn.log" 2>/dev/null || true
        start_uvicorn
    fi
    sleep 10
done
