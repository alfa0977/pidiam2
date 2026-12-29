#!/bin/bash
# scripts/keep-alive.sh — PIDIAM dev-server + tag-service keep-alive (start-only watchdog).
#
# Every CHECK_INTERVAL seconds it probes TCP :3000 (Next dev) and :3003
# (tag-service socket.io bridge). If nothing is listening AND no process
# exists (i.e. not mid-startup), it launches the service detached
# (setsid + nohup, reparented to init) so they survive tool shells /
# agent sessions being torn down. It NEVER kills a running server, so
# duplicate instances are impossible by construction.
#
# Launch detached from the project root:
#   ( cd /home/z/my-project && setsid nohup scripts/keep-alive.sh >/dev/null 2>&1 </dev/null & )
# Stop:  pkill -f scripts/keep-alive.sh

set -u
PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LOG="$PROJECT_DIR/dev.log"
PORT="${PORT:-3000}"
TAG_PORT="${TAG_PORT:-3003}"
TAG_DIR="$PROJECT_DIR/mini-services/tag-service"
CHECK_INTERVAL="${CHECK_INTERVAL:-10}"
SETTLE_SECONDS="${SETTLE_SECONDS:-15}"
MAX_LOG_BYTES=$((5 * 1024 * 1024))

cd "$PROJECT_DIR" || exit 1

# Singleton guard: only one watchdog instance may run. /tmp is wiped on
# reboot, so the lock never goes stale across machine restarts.
exec 9>/tmp/pidiam-keepalive.lock
if ! flock -n 9; then
  echo "[keep-alive] another instance holds the lock — exiting" >>"$LOG"
  exit 0
fi

log() { echo "[$(date -u +%FT%TZ)] [keep-alive] $*" >>"$LOG"; }

port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$PORT") >/dev/null 2>&1; }
tag_port_open() { (exec 3<>"/dev/tcp/127.0.0.1/$TAG_PORT") >/dev/null 2>&1; }

next_running() { pgrep -f "next dev -p|next-server" >/dev/null 2>&1; }
# The tag-service runs as bare `bun index.ts` (no dir in cmdline), so match
# bun processes by their working directory instead of a cmdline pattern.
tag_service_running() {
  local pid
  for pid in $(pgrep -f "bun index\.ts" 2>/dev/null); do
    if [ "$(readlink "/proc/$pid/cwd" 2>/dev/null)" = "$TAG_DIR" ]; then
      return 0
    fi
  done
  return 1
}

ensure_tag_service() {
  if ! tag_port_open && ! tag_service_running; then
    log "tag-service port $TAG_PORT down and no process — starting it"
    # node_modules is gitignored: a sandbox recycle leaves it empty.
    if [ ! -d "$TAG_DIR/node_modules/socket.io" ]; then
      log "tag-service deps missing — running bun install"
      (cd "$TAG_DIR" && bun install >>"$LOG" 2>&1)
    fi
    ( cd "$TAG_DIR" && setsid nohup bun index.ts >>"$LOG" 2>&1 </dev/null & )
  fi
}

rotate_log() {
  local size
  size=$(stat -c%s "$LOG" 2>/dev/null || echo 0)
  if [ "$size" -gt "$MAX_LOG_BYTES" ]; then
    tail -c 1048576 "$LOG" >"$LOG.tmp" 2>/dev/null && mv "$LOG.tmp" "$LOG"
  fi
}

log "watchdog started (port=$PORT, tagPort=$TAG_PORT, interval=${CHECK_INTERVAL}s, pid=$$)"
while true; do
  ensure_tag_service
  if ! port_open; then
    if next_running; then
      # server exists but not listening yet (compiling) — do not touch it
      sleep "$CHECK_INTERVAL"
      continue
    fi
    log "port $PORT down and no next process — starting dev server"
    # stale Turbopack cache (e.g. from a removed module graph) → clean slate
    [ -d .next/dev ] && rm -rf .next/dev
    ( setsid nohup bun run dev >>"$LOG" 2>&1 </dev/null & )
    sleep "$SETTLE_SECONDS"
    if curl -sf -m 10 "http://127.0.0.1:$PORT/api/v1/health" >>"$LOG" 2>&1; then
      log "dev server healthy"
    else
      log "dev server not healthy yet (will keep probing)"
    fi
  fi
  ensure_tag_service
  rotate_log
  sleep "$CHECK_INTERVAL"
done
