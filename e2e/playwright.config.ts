import { defineConfig } from "@playwright/test";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load test-specific env vars
dotenv.config({ path: path.resolve(__dirname, ".env.test") });

/** One test, many times, see tests.yml. */
const { ONLY, TIMES } = process.env;

export default defineConfig({
  testDir: "./tests",
  ...(ONLY && { grep: new RegExp(ONLY), repeatEach: Number(TIMES), maxFailures: 3 }),
  timeout: 60_000,
  expect: { timeout: 10_000 },
  workers: 1, // Electron tests share one app — must be serial
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    launchOptions: { executablePath: process.env.TRON_TEST_CHROMIUM },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
