/**
 * PIDIAM Live Tag Bridge (T-533)
 * ------------------------------------------------------------------
 * A mini socket.io service that turns static solver snapshots into a
 * live DCS-style tag feed:
 *   - Clients `emit("seed", { pidId, tags })` with tag bases derived
 *     from the hydraulic solver / component states.
 *   - The service random-walks each tag around its base (kind-aware
 *     jitter + bounds) and streams `tags:update` at 1 Hz.
 *   - On connect / re-seed, clients get `tags:snapshot` (full state).
 *
 * v2 (round 13): PER-SOCKET streams instead of per-pidId shared rooms.
 *   Each connected client owns an independent simulation stream seeded
 *   with ITS OWN bases, so the Animation Studio and the scenario runner
 *   (which derive different bases from different overlays) no longer
 *   race to re-seed one shared room (last-seeder-wins flip-flop is gone).
 *   The pidId room is still joined — but only for viewer counting.
 *
 * v2 also injects occasional "process upsets": a tag slowly drifts
 * 10–25% off base for ~20–40 s and then recovers, so deviation-driven
 * alarm states (HI/HIHI/LO/LOLO at ±8% / ±15%) are actually observable
 * — the same disturbance pattern a trainee would watch on a real DCS.
 *
 * In production the simulation loop is replaced by an OPC-UA / DCS
 * subscriber; the wire contract stays identical (TRAINING-DEFERRED note
 * in the worklog).
 *
 * Port is fixed at 3003; the Caddy gateway forwards requests that carry
 * `?XTransformPort=3003` (socket.io path MUST stay "/").
 */

import { createServer } from "http";
import { Server, type Socket } from "socket.io";

const PORT = 3003;
const UPDATE_INTERVAL_MS = 1000;
const HISTORY_NOTE = "history is kept client-side";

type TagKind = "flow" | "pressure" | "level" | "temperature" | "position";
type Quality = "good" | "uncertain";

interface TagSeed {
  tag: string;
  kind: TagKind;
  unit: string;
  base: number;
}

interface Drift {
  /** Direction + magnitude as a fraction of base (e.g. +0.18 → +18%). */
  target: number;
  /** Ticks remaining in the "out" phase; negative = "recover" phase. */
  ticks: number;
}

interface TagState {
  tag: string;
  kind: TagKind;
  unit: string;
  base: number;
  value: number;
  quality: Quality;
  drift?: Drift;
}

/** Per-socket simulation stream (v2 — fixes the multi-viewer seed race). */
interface StreamState {
  pidId: string;
  tags: Map<string, TagState>;
  seededAt: number;
}

/** Kind-aware random-walk jitter amplitudes (fraction of value per tick). */
const JITTER: Record<TagKind, number> = {
  flow: 0.012,
  pressure: 0.01,
  level: 0.006,
  temperature: 0.003,
  position: 0.002,
};

/** Per-tag probability of starting an upset drift each tick. */
const UPSET_PROB = 0.0022;
/** Upset target deviation range: ±10% … ±25% of base. */
const UPSET_MIN = 0.1;
const UPSET_MAX = 0.25;

/** Hard bounds keep the walk physically plausible around the base. */
function clamp(kind: TagKind, value: number, base: number): number {
  switch (kind) {
    case "flow":
      return Math.min(Math.max(value, Math.max(0, base * 0.25)), base * 1.25);
    case "pressure":
      return Math.min(Math.max(value, base * 0.6), base * 1.35);
    case "level":
      return Math.min(Math.max(value, Math.max(0, base - 15)), Math.min(100, base + 15));
    case "temperature":
      return Math.min(Math.max(value, base - 6), base + 6);
    case "position":
      return Math.min(Math.max(value, Math.max(0, base - 3)), Math.min(100, base + 3));
  }
}

function stepTag(t: TagState): TagState {
  const jit = JITTER[t.kind] ?? 0.008;
  let next = t.value * (1 + (Math.random() - 0.5) * 2 * jit);

  // ── upset drift dynamics ────────────────────────────────────────────
  let drift = t.drift;
  if (drift) {
    if (drift.ticks > 0) {
      // "out" phase: ease toward the upset target.
      const target = t.base * (1 + drift.target);
      next = next + (target - next) * 0.14;
      drift = { ...drift, ticks: drift.ticks - 1 };
    } else if (drift.ticks > -60) {
      // "recover" phase (negative counter): ease back toward base.
      next = next + (t.base - next) * 0.09;
      drift = { ...drift, ticks: drift.ticks - 1 };
    } else {
      drift = undefined; // recovered — clear
    }
    // Drop the drift once we are back within ±3% of base.
    if (drift && drift.ticks <= 0 && Math.abs(next - t.base) <= Math.abs(t.base) * 0.03) {
      drift = undefined;
    }
  } else if (Math.random() < UPSET_PROB) {
    // Start a new upset: direction random, magnitude 10–25% of base.
    const sign = Math.random() < 0.5 ? -1 : 1;
    const target = sign * (UPSET_MIN + Math.random() * (UPSET_MAX - UPSET_MIN));
    drift = { target, ticks: 8 + Math.floor(Math.random() * 16) };
  }

  const value = Math.round(clamp(t.kind, next, t.base) * 1000) / 1000;
  // Brief comms flicker for realism — recovers next tick.
  const quality: Quality = Math.random() < 0.006 ? "uncertain" : "good";
  return { ...t, value, quality, drift };
}

/** socket.id → stream (v2: independent per client). */
const streams = new Map<string, StreamState>();
const startedAt = Date.now();
let updatesSent = 0;

function applySeed(pidId: string, seeds: TagSeed[]): StreamState {
  const tags = new Map<string, TagState>();
  for (const s of seeds) {
    if (!s || typeof s.tag !== "string" || !Number.isFinite(s.base)) continue;
    const kind: TagKind = (["flow", "pressure", "level", "temperature", "position"] as TagKind[]).includes(s.kind)
      ? s.kind
      : "flow";
    tags.set(s.tag, {
      tag: s.tag,
      kind,
      unit: typeof s.unit === "string" ? s.unit : "",
      base: s.base,
      value: s.base,
      quality: "good",
    });
  }
  return { pidId, tags, seededAt: Date.now() };
}

function snapshotPayload(s: StreamState) {
  return {
    pidId: s.pidId,
    interval_ms: UPDATE_INTERVAL_MS,
    tags: Array.from(s.tags.values()).map(({ value, quality, ...rest }) => ({ ...rest, value, quality })),
    note: HISTORY_NOTE,
  };
}

/** Viewers currently joined to a drawing's room (any stream). */
function viewersOf(pidId: string): number {
  return io.sockets.adapter.rooms.get(`pid:${pidId}`)?.size ?? 0;
}

// ─── HTTP + socket.io on one server ─────────────────────────────────────────
// NOTE: with socket.io path "/" (mandatory for Caddy XTransformPort routing),
// the engine handles every HTTP request, so a plain HTTP handler would be dead
// code. Liveness probe = engine.io polling handshake:
//   curl "http://localhost:3003/?EIO=4&transport=polling"
const httpServer = createServer();

const io = new Server(httpServer, {
  // DO NOT change the path — Caddy routes on it (XTransformPort forwarding).
  path: "/",
  cors: { origin: "*", methods: ["GET", "POST"] },
  pingTimeout: 60000,
  pingInterval: 25000,
});

io.on("connection", (socket: Socket) => {
  socket.on("seed", (data: { pidId?: string; tags?: TagSeed[] }) => {
    const pidId = typeof data?.pidId === "string" ? data.pidId : "";
    const seeds = Array.isArray(data?.tags) ? data.tags : [];
    if (!pidId || seeds.length === 0) {
      socket.emit("seed:error", { error: "seed requires { pidId, tags[] }" });
      return;
    }
    // Join the pid room purely for viewer counting.
    void socket.join(`pid:${pidId}`);
    // v2: replace THIS socket's stream only — no room-wide re-seed.
    streams.set(socket.id, applySeed(pidId, seeds));
    socket.emit("tags:snapshot", snapshotPayload(streams.get(socket.id)!));
    console.log(
      `[seed] ${socket.id} → pid:${pidId} (${streams.get(socket.id)!.tags.size} tags, ` +
        `own stream; ${viewersOf(pidId)} viewer(s))`,
    );
  });

  socket.on("disconnect", () => {
    streams.delete(socket.id);
    console.log(`[disconnect] ${socket.id} (clients: ${io.engine.clientsCount}, streams: ${streams.size})`);
  });
});

// ─── 1 Hz simulation stream (per socket) ────────────────────────────────────
setInterval(() => {
  for (const [socketId, s] of streams) {
    if (s.tags.size === 0) continue;
    const socket = io.sockets.sockets.get(socketId);
    if (!socket || !socket.connected) continue;
    const updates = Array.from(s.tags.values()).map(stepTag);
    for (const u of updates) s.tags.set(u.tag, u);
    updatesSent += 1;
    socket.emit("tags:update", {
      pidId: s.pidId,
      ts: Date.now(),
      clients: viewersOf(s.pidId),
      updates: updates.map(({ value, quality, tag }) => ({ tag, value, quality })),
    });
  }
  // Periodic heartbeat log (proves the service is alive in /tmp logs).
  if (updatesSent % 300 === 0) {
    console.log(
      `[hb] uptime ${Math.round((Date.now() - startedAt) / 1000)}s · streams ${streams.size} · updates ${updatesSent}`,
    );
  }
}, UPDATE_INTERVAL_MS);

httpServer.listen(PORT, () => {
  console.log(`PIDIAM tag bridge v2 (per-socket streams) listening on :${PORT}`);
  console.log(`  updates every ${UPDATE_INTERVAL_MS} ms · upsets p=${UPSET_PROB}/tag/tick`);
});

process.on("SIGTERM", () => {
  console.log("SIGTERM — closing tag bridge");
  io.close(() => process.exit(0));
});
process.on("SIGINT", () => {
  console.log("SIGINT — closing tag bridge");
  io.close(() => process.exit(0));
});
