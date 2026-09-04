/** E2E probe through the Next dev rewrite on :3000 (browser-equivalent path). */
import { io } from "socket.io-client";

const socket = io("http://localhost:3000/?XTransformPort=3003", {
  path: "/",
  transports: ["polling", "websocket"],
  timeout: 6000,
  reconnection: false,
});

socket.on("connect", () => {
  console.log("connected:", socket.id, "transport:", socket.io.engine.transport.name);
  socket.emit("seed", {
    pidId: "probe-pid",
    tags: [{ tag: "FT-301", kind: "flow", unit: "m³/h", base: 185.1 }],
  });
});
socket.on("tags:snapshot", (s: any) => {
  console.log("snapshot:", JSON.stringify(s));
  socket.disconnect();
  process.exit(0);
});
socket.on("connect_error", (e: any) => {
  console.log("connect_error:", String(e?.message ?? e), "| desc:", JSON.stringify(e?.description ?? null));
  process.exit(1);
});
setTimeout(() => {
  console.log("TIMEOUT — no snapshot");
  process.exit(2);
}, 9000);
