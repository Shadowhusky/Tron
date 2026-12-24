/**
 * Starts a finished package the way people do, with an empty home, and checks that its parts work:
 * the window, a shell, and the web server that runs as a second process.
 *
 *   node scripts/check-package.mjs release/linux-unpacked/tron
 */
import { _electron } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const executablePath = path.resolve(process.argv[2]);
const home = fs.mkdtempSync(path.join(os.tmpdir(), "tron-package-"));
const port = await new Promise((resolve) => {
  const probe = net.createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});
fs.writeFileSync(path.join(home, ".zshrc"), "");
fs.writeFileSync(
  path.join(home, "tron.config.json"),
  JSON.stringify({ configured: true, tutorialCompleted: true, autoUpdate: false, webServer: { enabled: true, port, expose: false } }),
);

const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
// Windows finds its own folders through USERPROFILE and does not start without them.
const own = process.platform === "win32" ? {} : { HOME: home, CFFIXED_USER_HOME: home };
const app = await _electron.launch({
  executablePath,
  args: ["--hidden", "--headless", "--mute-audio", "--use-mock-keychain", ...(process.platform === "linux" ? ["--no-sandbox"] : [])],
  env: { ...env, ...own, NODE_ENV: "test", TRON_TEST_PROFILE: home },
  timeout: 60_000,
});

const within = async (what, look, ms = 30_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) {
    const found = await look().catch(() => null);
    if (found) return console.log(`ok  ${what}: ${found}`);
  }
  throw new Error(`${what}: nothing after ${ms / 1000} s`);
};

try {
  const page = await app.firstWindow();
  await page.waitForSelector(".xterm-screen", { timeout: 60_000 });

  const errors = [];
  page.on("console", (message) => {
    const { url } = message.location();
    // Tron looks for a model server on this computer. Most have none.
    if (message.type() === "error" && !url.startsWith("tron:")) errors.push(`${message.text()} ${url}`);
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.reload();
  await page.waitForSelector(".xterm-screen", { timeout: 60_000 });
  if (errors.length) throw new Error(`The page reports:\n${errors.join("\n")}`);
  console.log(`ok  window: Tron ${await app.evaluate(({ app }) => app.getVersion())}, Electron ${await app.evaluate(() => process.versions.electron)}`);

  const history = () =>
    page.evaluate(() => {
      const { tabs } = JSON.parse(localStorage.getItem("tron_layout_v1"));
      return window.electron.ipcRenderer.invoke("terminal.getHistory", tabs[0].activeSessionId);
    });
  await within("shell", async () => (await history())?.length && "it printed a prompt");
  const type = (line) =>
    page.evaluate((line) => {
      const { tabs } = JSON.parse(localStorage.getItem("tron_layout_v1"));
      window.electron.ipcRenderer.send("terminal.write", { id: tabs[0].activeSessionId, data: `${line}\r` });
    }, line);
  await type("echo tron-check");
  await within("command", async () => (await history()).split("tron-check").length > 2 && "it ran and answered");
  // It runs this package as Node, with a file from beside the archive.
  await type("tron list");
  await within("tron", async () => /No terminal is open from here/.exec(await history())?.[0]);
  await within("keeper", () => app.evaluate(({ app }) => process.getBuiltinModule("fs").readFileSync(`${app.getAppPath()}/shared/keeper.py`, "utf8").includes("class Keeper") && "it is inside"));
  // Without it Tron would use the one of the system, where pictures and answers for programs get lost.
  if (process.platform === "win32")
    await within("console", async () => /OpenConsole\.exe/.exec(execFileSync("tasklist", ["/FI", "IMAGENAME eq OpenConsole.exe"], { encoding: "utf8" }))?.[0]);
  await within("web server", async () => /<title>[^<]*/.exec(await (await fetch(`http://127.0.0.1:${port}/`)).text())?.[0].slice(7));
} finally {
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.destroy())).catch(() => {});
  await app.close().catch(() => {});
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
