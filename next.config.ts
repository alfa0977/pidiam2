import type { NextConfig } from "next";

// NOTE: the `eslint` config key was removed in Next 16 (along with the
// `next lint` command) — `package.json` "lint" now runs a scoped type-check.
const nextConfig: NextConfig = {
  // The sandbox's outbound IP changed after a reboot, so the dev server
  // treats browser requests from 127.0.0.1 as cross-origin and silently
  // blocks dev resources (RSC page-segment chunks, fonts) — which kills
  // client hydration with zero console errors. Allowlisted origins fix it.
  allowedDevOrigins: ["127.0.0.1", "localhost", "21.0.4.109", "preview-chat-806a5807-55d7-4b54-bf1d-bec9b64b25c3.space-z.ai"],

  // WASM/native server packages must be loaded at runtime from node_modules
  // (mupdf ships .wasm; sharp ships prebuilt binaries; z-ai-web-dev-sdk is a
  // server-only AI SDK) — bundling them breaks their loaders.
  serverExternalPackages: ["mupdf", "sharp", "z-ai-web-dev-sdk"],
};

export default nextConfig;
