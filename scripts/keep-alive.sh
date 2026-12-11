#!/bin/bash
# scripts/keep-alive.sh — PIDIAM dev-server keep-alive (start-only watchdog).
#
# Every CHECK_INTERVAL seconds it probes TCP :3000. If nothing is listening
# AND no `next dev` process exists (i.e. not mid-startup), it launches
# `bun run dev` detached (setsid + nohup, reparented to init) so the server
# survives tool shells / agent sessions being torn down. It NEVER kills a
# running server, so duplicate instances are impossible by construction.
#
# Launch detached from the project root:
#   ( cd /home/z/my-project && setsid nohup scripts/keep-alive.sh >/dev/null 2>&1 </dev/null & )
# Stop:  pkill -f scripts/keep-alive.sh

set -u
PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LOG="$PROJECT_DIR/dev.log"
PORT="${PORT:-3000}"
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

next_running() { pgrep -f "next dev -p|next-server" >/dev/null 2>&1; }

rotate_log() {
  local size
  size=$(stat -c%s "$LOG" 2>/dev/null || echo 0)
  if [ "$size" -gt "$MAX_LOG_BYTES" ]; then
    tail -c 1048576 "$LOG" >"$LOG.tmp" 2>/dev/null && mv "$LOG.tmp" "$LOG"
  fi
}

log "watchdog started (port=$PORT, interval=${CHECK_INTERVAL}s, pid=$$)"
while true; do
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
  rotate_log
  sleep "$CHECK_INTERVAL"
done
