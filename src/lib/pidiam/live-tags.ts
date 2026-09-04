"use client";

/**
 * Live tag bridge hook (agent-source.md T-533).
 *
 * Connects to the PIDIAM tag-service mini-service (socket.io on port
 * 3003, routed through the Caddy gateway via `?XTransformPort=3003`).
 * The view seeds tag bases derived from the hydraulic solver, then
 * receives 1 Hz random-walk updates — a DCS-style live feed. In
 * production the service's simulation loop is replaced by an OPC-UA/DCS
 * subscriber; the wire contract stays identical (TRAINING-DEFERRED).
 *
 * Reachability probe: on origins where the bridge is not deployed (e.g.
 * bare `next dev` without the gateway), the hook degrades to "offline"
 * instead of spamming socket.io retries, and re-probes every 30 s.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";

export type TagKind = "flow" | "pressure" | "level" | "temperature" | "position";
export type TagQuality = "good" | "uncertain";
export type LiveStatus = "connecting" | "live" | "offline";

export interface TagSeed {
  tag: string;
  kind: TagKind;
  unit: string;
  base: number;
}

export interface LiveTag {
  tag: string;
  kind: TagKind;
  unit: string;
  base: number;
  value: number;
  quality: TagQuality;
  ts: number;
  /** Newest last; capped at HISTORY_LEN samples (~90 s at 1 Hz). */
  history: number[];
}

export interface LiveTagsState {
  status: LiveStatus;
  tags: LiveTag[];
  meta: {
    clients: number;
    updates: number;
    intervalMs: number;
    lastTs: number | null;
  };
}

interface SnapshotPayload {
  pidId: string;
  interval_ms: number;
  tags: { tag: string; kind: TagKind; unit: string; base: number; value: number; quality: TagQuality }[];
}

interface UpdatePayload {
  pidId: string;
  ts: number;
  clients?: number;
  updates: { tag: string; value: number; quality: TagQuality }[];
}

const HISTORY_LEN = 90;
const TAG_SERVICE_PORT = 3003;
const REPROBE_MS = 30_000;

const EMPTY_MAP = new Map<string, LiveTag>();
const META0: LiveTagsState["meta"] = { clients: 0, updates: 0, intervalMs: 1000, lastTs: null };

/**
 * All socket-driven state lives in one core object tagged with the pid it
 * belongs to. When the pid switches, the derived view below resets to
 * "connecting" without any setState-in-effect (React-recommended derived
 * state; every setCore happens inside async socket callbacks).
 */
interface CoreState {
  owner: string | null;
  status: LiveStatus;
  map: Map<string, LiveTag>;
  meta: LiveTagsState["meta"];
}

export function useLiveTags(pidId: string | null, seeds: TagSeed[], seedKey: string): LiveTagsState {
  const [core, setCore] = useState<CoreState>({
    owner: null,
    status: "connecting",
    map: EMPTY_MAP,
    meta: META0,
  });

  const socketRef = useRef<Socket | null>(null);
  const seedsRef = useRef(seeds);
  const pidRef = useRef(pidId);

  // Keep latest seeds/pid available to socket handlers (sanctioned ref-sync
  // effect — never assign refs during render).
  useEffect(() => {
    seedsRef.current = seeds;
    pidRef.current = pidId;
  }, [seeds, pidId]);

  useEffect(() => {
    if (!pidId) return;

    let cancelled = false;
    let probeTimer: ReturnType<typeof setTimeout> | null = null;

    /** Engine.io polling handshake doubles as the liveness probe. */
    const probeReachable = async (): Promise<boolean> => {
      try {
        const res = await fetch(
          `/?EIO=4&transport=polling&XTransformPort=${TAG_SERVICE_PORT}`,
          { cache: "no-store" },
        );
        return res.ok && (await res.text()).startsWith("0{");
      } catch {
        return false;
      }
    };

    const connect = () => {
      if (cancelled) return;
      const socket = io(`/?XTransformPort=${TAG_SERVICE_PORT}`, {
        // Polling first (socket.io default): the initial HTTP handshake passes
        // through proxies/rewrites (Next dev, Caddy) reliably; engine.io then
        // upgrades to websocket when the path supports it.
        transports: ["polling", "websocket"],
        reconnection: true,
        reconnectionDelay: 2000,
        reconnectionDelayMax: 8000,
        timeout: 8000,
      });
      socketRef.current = socket;

      socket.on("connect", () => {
        if (cancelled) return;
        setCore((c) => ({ ...c, owner: pidId, status: "live" }));
        socket.emit("seed", { pidId: pidRef.current, tags: seedsRef.current });
      });
      socket.on("disconnect", () => setCore((c) => (c.owner === pidId ? { ...c, status: "offline" } : c)));
      // Pre-first-connect failures: owner is still null — claim it so the
      // chip shows "offline" instead of a stuck "connecting…".
      socket.on("connect_error", () =>
        setCore((c) =>
          c.owner === pidId || c.owner === null ? { ...c, owner: pidId, status: "offline" } : c,
        ),
      );

      socket.on("tags:snapshot", (snap: SnapshotPayload) => {
        if (cancelled || snap.pidId !== pidRef.current) return;
        setCore((c) => {
          const prev = c.owner === pidId ? c.map : EMPTY_MAP;
          const next = new Map<string, LiveTag>();
          for (const t of snap.tags) {
            const old = prev.get(t.tag);
            // Keep sparkline history across rebases when the base moved
            // less than 50% (same regime); clear it on regime changes.
            const keepHist = !!old && Math.abs(old.base - t.base) <= Math.abs(old.base) * 0.5 + 1e-9;
            next.set(t.tag, {
              tag: t.tag,
              kind: t.kind,
              unit: t.unit,
              base: t.base,
              value: t.value,
              quality: t.quality,
              ts: Date.now(),
              history: keepHist && old ? old.history : [t.value],
            });
          }
          return { ...c, owner: pidId, map: next, meta: { ...c.meta, intervalMs: snap.interval_ms, lastTs: Date.now() } };
        });
      });

      socket.on("tags:update", (u: UpdatePayload) => {
        if (cancelled || u.pidId !== pidRef.current) return;
        setCore((c) => {
          if (c.owner !== pidId) return c;
          const next = new Map(c.map);
          for (const up of u.updates) {
            const cur = next.get(up.tag);
            if (!cur) continue;
            const history = cur.history.length >= HISTORY_LEN ? cur.history.slice(1) : cur.history.slice();
            history.push(up.value);
            next.set(up.tag, { ...cur, value: up.value, quality: up.quality, ts: u.ts, history });
          }
          return {
            ...c,
            map: next,
            meta: {
              ...c.meta,
              updates: c.meta.updates + 1,
              lastTs: u.ts,
              clients: u.clients ?? c.meta.clients,
            },
          };
        });
      });
    };

    const attempt = async () => {
      if (cancelled) return;
      const ok = await probeReachable();
      if (cancelled) return;
      if (ok) {
        connect();
        return;
      }
      setCore((c) => (c.owner === pidId ? { ...c, status: "offline" } : c));
      probeTimer = setTimeout(() => void attempt(), REPROBE_MS);
    };

    void attempt();

    return () => {
      cancelled = true;
      if (probeTimer) clearTimeout(probeTimer);
      socketRef.current?.removeAllListeners();
      socketRef.current?.disconnect();
      socketRef.current = null;
    };
  }, [pidId]);

  // Re-seed when solver output changes the bases (e.g. animation refetch
  // after a state change). No-op before the first connection.
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !socket.connected || !pidId || seeds.length === 0) return;
    socket.emit("seed", { pidId, tags: seeds });
  }, [seedKey, pidId, seeds]);

  // Derived, pid-scoped view — resets to "connecting"/empty on drawing switch
  // with zero setState-in-effect.
  const tags = useMemo(
    () => (core.owner === pidId ? Array.from(core.map.values()) : []),
    [core, pidId],
  );
  const status: LiveStatus = core.owner === pidId ? core.status : "connecting";
  const meta = core.owner === pidId ? core.meta : META0;

  return { status, tags, meta };
}

/** Deterministic 0..1 hash from a tag name — stable across refetches. */
export function tagHash(tag: string): number {
  let h = 0;
  for (let i = 0; i < tag.length; i++) h = (h * 31 + tag.charCodeAt(i)) >>> 0;
  return (h % 1000) / 1000;
}
