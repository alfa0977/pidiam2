import type { NextConfig } from "next";

// NOTE: the `eslint` config key was removed in Next 16 (along with the
// `next lint` command) — `package.json` "lint" now runs a scoped type-check.
const nextConfig: NextConfig = {
  // WASM/native server packages must be loaded at runtime from node_modules
  // (mupdf ships .wasm; sharp ships prebuilt binaries; z-ai-web-dev-sdk is a
  // server-only AI SDK) — bundling them breaks their loaders.
  serverExternalPackages: ["mupdf", "sharp", "z-ai-web-dev-sdk"],
};

export default nextConfig;
