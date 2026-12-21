// The client for MCP and a reader for TOML in one file, so that the app carries 0.3 MB of them and not 27 MB.
import { fileURLToPath } from "node:url";
import { build } from "vite";

await build({
  configFile: false,
  root: fileURLToPath(new URL("..", import.meta.url)),
  logLevel: "error",
  ssr: { noExternal: true },
  build: {
    ssr: "shared/mcpSdk.mjs",
    outDir: "dist-server",
    emptyOutDir: false,
    target: "node20",
    minify: true,
    rollupOptions: { output: { format: "cjs", entryFileNames: "mcpSdk.cjs", inlineDynamicImports: true } },
  },
});
