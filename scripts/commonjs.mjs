import { writeFileSync } from "node:fs";

// The repository is ESM, but the main process is compiled to CommonJS. Without this file Electron refuses to start.
writeFileSync(new URL("../dist-electron/package.json", import.meta.url), '{ "type": "commonjs" }\n');
