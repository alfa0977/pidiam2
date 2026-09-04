/** E2E probe for the tag bridge: seed → snapshot → 3 updates, then exit. */
import { io } from "socket.io-client";

const socket = io("http://localhost:3003", {
  path: "/",
  transports: ["websocket", "polling"],
  timeout: 5000,
});

const seen = { snapshot: 0, updates: 0 };
const t0 = Date.now();

socket.on("connect", () => {
  console.log("connected:", socket.id);
  socket.emit("seed", {
    pidId: "test-pid",
    tags: [
      { tag: "FT-301", kind: "flow", unit: "m³/h", base: 185.1 },
      { tag: "LT-301", kind: "level", unit: "%", base: 58.4 },
      { tag: "PI-301A", kind: "pressure", unit: "bar", base: 3.7 },
    ],
  });
});

socket.on("tags:snapshot", (s: any) => {
  seen.snapshot++;
  console.log("snapshot:", JSON.stringify(s));
});

socket.on("tags:update", (u: any) => {
  seen.updates++;
  console.log("update:", JSON.stringify(u));
  if (seen.updates >= 3) {
    console.log(`PROBE OK — snapshots=${seen.snapshot} updates=${seen.updates} in ${Date.now() - t0}ms`);
    socket.disconnect();
    process.exit(0);
  }
});

socket.on("connect_error", (e: any) => {
  console.log("connect_error:", String(e));
  process.exit(1);
});

setTimeout(() => {
  console.log(`PROBE TIMEOUT — snapshots=${seen.snapshot} updates=${seen.updates}`);
  process.exit(seen.snapshot > 0 ? 2 : 3);
}, 9000);
