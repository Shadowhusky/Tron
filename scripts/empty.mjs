import { rmSync } from "node:fs";

// tsc leaves the output of modules that no longer exist, and a package would take it along.
for (const folder of process.argv.slice(2)) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
