/**
 * A real update: installs one release, lets it find, fetch and install the newest one, and opens that.
 * It uses the real folders of whoever runs it, so it only runs on the computers of GitHub.
 *
 *   node scripts/check-update.mjs 1.12.2 1.13.0
 */
import { _electron } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const [from, to] = process.argv.slice(2);
if (!process.env.GITHUB_ACTIONS) throw new Error("This installs Tron for real, so it only runs on GitHub.");
if (!/^\d+\.\d+\.\d+$/.test(from) || !/^\d+\.\d+\.\d+$/.test(to)) throw new Error("Which versions? node scripts/check-update.mjs 1.12.2 1.13.0");

const { platform } = process;
const folder = fs.mkdtempSync(path.join(os.homedir(), "tron-update-"));
const pictures = path.resolve("update-results");
fs.mkdirSync(pictures, { recursive: true });
const run = (program, ...args) => execFileSync(program, args, { encoding: "utf8" }).trim();
const running = (what) => {
  try {
    return platform === "win32" ? /Tron\.exe/.test(run("tasklist", "/FI", "IMAGENAME eq Tron.exe")) : !!run("pgrep", "-f", what);
  } catch {
    return false;
  }
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(what, look, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(500)) {
    const found = await look();
    if (found) return console.log(`ok  ${what}${found === true ? "" : `: ${found}`}`);
  }
  try {
    console.log(platform === "win32" ? run("powershell", "-NoProfile", "-Command", "Get-CimInstance Win32_Process | Where-Object CommandLine -match 'tron' | Format-List Name, CommandLine") : run("sh", "-c", "ps -eo pid,etime,args | grep -i tron | grep -v grep"));
  } catch { /* nothing runs */ }
  throw new Error(`${what}: not after ${seconds} s`);
}

async function download(name) {
  const file = path.join(folder, name);
  const answer = await fetch(`https://github.com/Shadowhusky/Tron/releases/download/v${from}/${name}`);
  if (!answer.ok) throw new Error(`${name}: ${answer.status}`);
  await pipeline(Readable.fromWeb(answer.body), fs.createWriteStream(file));
  return file;
}

/** How each system installs a release, which version is there afterwards, and what starts it. */
const systems = {
  darwin: {
    async install() {
      run("ditto", "-xk", await download(`Tron-${from}-arm64-mac.zip`), "/Applications");
      return "/Applications/Tron.app/Contents/MacOS/Tron";
    },
    version: () => run("defaults", "read", "/Applications/Tron.app/Contents/Info.plist", "CFBundleShortVersionString"),
    after: () => "/Applications/Tron.app/Contents/MacOS/Tron",
    whole: () => run("codesign", "--verify", "--deep", "--strict", "/Applications/Tron.app") || "its signature is whole",
  },
  linux: {
    async install() {
      const file = await download(`Tron-${from}.AppImage`);
      fs.chmodSync(file, 0o755);
      return file;
    },
    version: () => (fs.existsSync(systems.linux.after()) ? to : from),
    after: () => path.join(folder, `Tron-${to}.AppImage`),
  },
  win32: {
    async install() {
      run(await download(`Tron-Setup-${from}.exe`), "/S", "/currentuser");
      return systems.win32.after();
    },
    // While the installer works there may be no program for a moment.
    version: () => !systems.win32.after() ? "" : run("powershell", "-NoProfile", "-Command", `(Get-Item '${systems.win32.after()}' -ErrorAction SilentlyContinue).VersionInfo.ProductVersion`).split(".").slice(0, 3).join("."),
    after: () => ["tron", "Tron"].map((name) => path.join(process.env.LOCALAPPDATA, "Programs", name, "Tron.exe")).find((file) => fs.existsSync(file)) ?? "",
  },
};
const here = systems[platform];

const { ELECTRON_RUN_AS_NODE: _, ...env } = process.env;
async function open(program) {
  const app = await _electron.launch({ executablePath: program, args: ["--mute-audio", ...(platform === "linux" ? ["--no-sandbox"] : [])], env, timeout: 120_000 });
  const page = await app.firstWindow();
  // Only somebody who watches the page, like this script, is asked whether it may go.
  page.on("dialog", (question) => question.accept().catch(() => {}));
  // The window begins with an empty document.
  await page.waitForFunction(() => !!window.electron?.ipcRenderer && !!document.querySelector(".xterm-screen, .setup, [data-testid='onboarding-wizard']"), null, { timeout: 90_000 });
  return { app, page };
}
const ask = (page, channel) => page.evaluate((name) => window.electron.ipcRenderer.invoke(name), channel);
const output = (page) =>
  page.evaluate(async () => {
    const saved = Object.entries(localStorage).find(([name]) => name.startsWith("tron_layout_v1"));
    const { tabs = [] } = JSON.parse(saved?.[1] ?? "{}");
    return (await Promise.all(tabs.map((tab) => window.electron.ipcRenderer.invoke("terminal.getHistory", tab.activeSessionId)))).join("\n");
  });

const MODEL = { provider: "openai-compat", model: "some-model", baseUrl: "http://127.0.0.1:9", apiKey: "sk-of-the-old-one" };
const MACHINE = { id: "old-1", name: "Old box", host: "127.0.0.1", port: 9, username: "sam", authMethod: "password", saveCredentials: true, savedPassword: "old password" };

const program = await here.install();
await until(`Tron ${from} is installed`, () => here.version() === from || platform === "linux");
const { app, page } = await open(program);
await page.evaluate(async ([model, machine]) => {
  const { provider, ...entry } = model;
  const { ipcRenderer } = window.electron;
  await ipcRenderer.writeConfig({ configured: true, tutorialCompleted: true, theme: "light", webServer: { enabled: false }, ai: model, providerConfigs: { [provider]: entry } });
  await ipcRenderer.invoke("ssh.profiles.write", [machine]);
  localStorage.setItem("tron_configured", "true");
  localStorage.setItem("tron_tutorial_completed", "true");
}, [MODEL, MACHINE]);
await page.reload();
await page.waitForSelector(".xterm-screen", { timeout: 60_000 });
await page.waitForTimeout(4000);
// Not through the page, because that looked different in every version.
await page.evaluate(() => {
  const { tabs } = JSON.parse(Object.entries(localStorage).find(([name]) => name.startsWith("tron_layout_v1"))[1]);
  window.electron.ipcRenderer.send("terminal.write", { id: tabs[0].activeSessionId, data: "echo king''fisher\r" });
});
await until("a session with some output", async () => /kingfisher/.test(await output(page)));

const state = async () => {
  const now = await ask(page, "updater.getStatus");
  if (now.status === "error") throw new Error(`The updater says: ${now.lastError}`);
  return now;
};
await ask(page, "updater.checkForUpdates");
await until(`Tron ${from} finds Tron ${to}`, async () => {
  const { status, updateInfo } = await state();
  return status === "available" && updateInfo?.version === to && `${updateInfo.releaseNotes.length} characters of notes`;
});
await page.waitForTimeout(1500);
await page.screenshot({ path: path.join(pictures, `1-offered-${platform}.png`) });
await page.evaluate(() => void window.electron.ipcRenderer.invoke("updater.downloadUpdate"));
await until("it is downloaded", async () => (await state()).status === "downloaded", 400);
await page.waitForTimeout(platform === "darwin" ? 15_000 : 1000); // a Mac still unpacks it
const old = app.process();
await page.evaluate(() => void window.electron.ipcRenderer.invoke("updater.quitAndInstall")).catch(() => {});
await until("the old one has ended", () => old.exitCode !== null || old.signalCode !== null, 90);
const isOld = from.localeCompare("1.13.0", "en", { numeric: true }) <= 0;
if (platform === "win32" && isOld) {
  // Up to 1.13.0 the installer asks its questions again. Nobody is here to answer, so it goes on as later versions start it.
  const installer = path.join(process.env.LOCALAPPDATA, "tron-updater", "pending", `Tron-Setup-${to}.exe`);
  await until("the installer has started", () => run("tasklist").includes(`Tron-Setup-${to}`));
  run("taskkill", "/F", "/T", "/IM", path.basename(installer));
  spawn(installer, ["--updated", "/S", "--force-run"], { detached: true, stdio: "ignore" }).unref();
}
await until(`Tron ${to} is in its place`, () => here.version() === to, 180);
if (here.whole) console.log(`ok  ${here.whole()}`);
await until("it came back by itself", () => running(here.after()), 90);
await wait(12_000);

if (platform === "darwin") {
  const project = path.join(os.homedir(), "my project");
  fs.mkdirSync(project, { recursive: true });
  run("open", "-a", "Tron", project);
  await wait(8000);
  run("screencapture", "-x", path.join(pictures, "2-the-mac-afterwards.png"));
  // EXPERIMENT: what makes macOS show the new icon?
  const APP = "/Applications/Tron.app";
  const REGISTER = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";
  const attempt = (what) => {
    try {
      what();
    } catch (error) {
      console.log("    could not:", String(error.message).split("\n")[0]);
    }
  };
  const look = async (name) => {
    await wait(9000);
    run("screencapture", "-x", path.join(pictures, `icon-${name}.png`));
    attempt(() => run("osascript", "-l", "JavaScript", "-e", `ObjC.import("AppKit"); const i = $.NSWorkspace.sharedWorkspace.iconForFile("${APP}"); i.TIFFRepresentation.writeToFileAtomically("${path.join(pictures, `system-${name}.tiff`)}", true)`));
  };
  const again = async () => {
    attempt(() => run("pkill", "-f", here.after()));
    await wait(5000);
    run("open", "-a", "Tron");
  };
  await look("0-after-the-update");
  await again();
  await look("1-next-start");
  attempt(() => run("touch", APP));
  await again();
  await look("2-touched-and-started");
  attempt(() => run(REGISTER, "-f", APP));
  await again();
  await look("3-registered-and-started");
  attempt(() => run("killall", "Dock"));
  await look("4-dock-started-again");
  await again();
  await look("5-and-the-app-too");
  attempt(() => run("killall", "iconservicesagent"));
  attempt(() => run("killall", "Dock"));
  await again();
  await look("6-icon-service-too");
}
// Ended as people end it: Windows closes the window, the others tell the main part.
if (platform === "win32") {
  const end = (...how) => {
    try {
      run("taskkill", ...how, "/IM", "Tron.exe");
    } catch {
      // Parts without a window cannot be asked, and in the end none is left.
    }
  };
  end();
  await wait(8000);
  end("/F", "/T");
}
// An AppImage runs from a place of its own. Only the main part is told to end, and that ends the others.
else if (platform === "linux") run("sh", "-c", "ps -eo pid,args | grep '/tmp/.mount_Tron' | grep -v -e --type= -e grep | awk '{print $1}' | xargs -r kill");
else run("pkill", "-f", here.after());
await wait(6000);

const next = await open(here.after());
await next.page.locator(".xterm-screen").locator("visible=true").first().waitFor({ timeout: 60_000 });
const version = await next.app.evaluate(({ app }) => app.getVersion());
if (version !== to) throw new Error(`Tron ${version} was opened`);
await until(`Tron ${to} opens with what was there`, async () => /kingfisher/.test(await output(next.page)), 30).catch(async (error) => {
  const folder = path.join(await next.app.evaluate(({ app }) => app.getPath("userData")), "terminal-history");
  console.log("shown:", JSON.stringify((await output(next.page)).slice(-400)));
  for (const name of fs.existsSync(folder) ? fs.readdirSync(folder) : []) console.log(name, fs.statSync(path.join(folder, name)).mtime.toISOString(), /kingfisher/.test(fs.readFileSync(path.join(folder, name), "utf8")));
  await next.page.screenshot({ path: path.join(pictures, `3-afterwards-${platform}.png`) });
  if (platform !== "win32" || !isOld) throw error;
  console.log("--  What the session had printed is gone. Up to 1.13.0 that happens when the installer stops every part of Tron at once.");
});
const { config, machines } = await next.page.evaluate(async () => {
  const { ipcRenderer } = window.electron;
  return { config: await ipcRenderer.readConfig(), machines: await ipcRenderer.invoke("ssh.profiles.read") };
});
const kept = {
  look: config.theme === "light",
  model: config.ai?.provider === MODEL.provider && config.ai.model === MODEL.model && config.ai.baseUrl === MODEL.baseUrl,
  "its key": config.ai?.apiKey === MODEL.apiKey && config.providerConfigs?.[MODEL.provider]?.apiKey === MODEL.apiKey,
  machine: machines?.length === 1 && machines[0].name === MACHINE.name,
  "its password": machines?.[0]?.savedPassword === MACHINE.savedPassword,
};
const lost = Object.keys(kept).filter((what) => !kept[what]);
if (lost.length) throw new Error(`Lost on the way: ${lost.join(", ")}`);
console.log(`ok  it still has: ${Object.keys(kept).join(", ")}`);
await next.page.waitForTimeout(3000);
if (platform === "darwin") {
  const names = (await next.page.locator(".session-row").allInnerTexts()).map((name) => name.split("\n")[0]);
  if (!names.includes("my project")) throw new Error(`The folder that was handed to it is not there: ${names.join(", ")}`);
  console.log("ok  the folder it was given by the system has a session");
}
await next.page.screenshot({ path: path.join(pictures, `3-afterwards-${platform}.png`) });
if (platform === "darwin") {
  await next.app.evaluate(({ app }) => app.dock.setIcon("/Applications/Tron.app/Contents/Resources/icon.icns")).catch((error) => console.log("    icns:", error.message.split("\n")[0]));
  await wait(4000);
  run("screencapture", "-x", path.join(pictures, "icon-7-set-by-tron.png"));
}
await next.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((win) => win.destroy())).catch(() => {});
await next.app.close().catch(() => {});
