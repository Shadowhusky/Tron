import { test as base, _electron, type ElectronApplication, type Page } from "@playwright/test";
import path from "path";
import "../helpers/screen";
import fs from "node:fs";
import { fileURLToPath } from "url";
import { plainEnvironment } from "../helpers/environment";
import { homeAt, programsAt, removeFolder } from "../helpers/shell";
import { slowDown } from "../helpers/slow";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const versionIn = (file: string): string => JSON.parse(fs.readFileSync(path.resolve(__dirname, "../..", file), "utf8")).version;
/** What Tron calls its version here. Without a package around it that is the one of Electron. */
export const VERSION = versionIn(process.env.TRON_TEST_PACKAGE ? "package.json" : "node_modules/electron/package.json");

type AppFixture = {
  /** More environment for the app, e.g. `test.use({ appEnv: { SHELL: "/bin/bash" } })`. */
  appEnv: Record<string, string>;
  /** Settings that are there from the first start on. */
  appConfig: Record<string, unknown>;
  electronApp: ElectronApplication;
  page: Page;
};

/**
 * Bypass the onboarding wizard by injecting localStorage state and reloading.
 * This is 100% reliable compared to UI click-throughs which fail due to Framer Motion transitions.
 */
async function dismissOnboarding(page: Page): Promise<void> {
  // Inject required localStorage keys
  await page.evaluate(({ provider, model, baseUrl, apiKey }) => {
    localStorage.setItem("tron_configured", "true");
    localStorage.setItem("tron_tutorial_completed", "true");
    localStorage.setItem("tron_theme", "dark");
    localStorage.setItem("tron_view_mode", "terminal");

    // Inject AI settings so tests launch with the requested model instead of a fallback
    if (provider && model) {
      const config = { provider, model, baseUrl, apiKey, contextWindow: 4000, maxAgentSteps: 100 };
      localStorage.setItem("tron_ai_config", JSON.stringify(config));
      localStorage.setItem("tron_provider_configs", JSON.stringify({ [provider]: config }));
    }
  }, {
    provider: process.env.TEST_PROVIDER,
    model: process.env.TEST_MODEL,
    baseUrl: process.env.TEST_BASE_URL,
    apiKey: process.env.TEST_API_KEY
  });

  // Reload the Electron BrowserWindow to apply the injected state cleanly
  await page.reload();
}

export function launchTron(profilePath: string, env: Record<string, string> = {}, more: string[] = [], isShown = process.env.SHOW_UI === "true"): Promise<ElectronApplication> {
  // A finished package instead of the build: TRON_TEST_PACKAGE=release/linux-unpacked/tron
  const executablePath = process.env.TRON_TEST_PACKAGE;
  const app = executablePath ? (process.platform === "linux" ? ["--no-sandbox"] : []) : [path.resolve(__dirname, "../../dist-electron/main.js")];
  // Saved sessions, shell files and the keychain belong to whoever runs the tests.
  const home = path.join(profilePath, "home");
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, ".zshrc"), "", { flag: "a" });
  return _electron.launch({
    executablePath,
    args: ["--mute-audio", "--disable-notifications", "--use-mock-keychain", ...app, ...(isShown ? [] : ["--hidden", "--headless", "--screen-info={2560x1440}"]), ...more],
    env: { ...plainEnvironment(), ...env, ...homeAt(home), CFFIXED_USER_HOME: home, NODE_ENV: "test", TRON_TEST_PROFILE: profilePath, TRON_TEST_TAILSCALE: path.join(profilePath, "tailscale") },
  });
}

/** Dirty shells ask before they are discarded. Only the isolated test profile can skip that. */
export async function quitTron(app: ElectronApplication): Promise<void> {
  if (app.process().exitCode !== null) return;
  const { status, expectedStatus } = base.info();
  if (status !== expectedStatus) for (const page of app.windows()) await tellWhatItShows(page);
  const { profile, pid } = await app.evaluate(({ app, BrowserWindow }) => {
    for (const win of BrowserWindow.getAllWindows()) win.destroy();
    return { profile: app.getPath("userData"), pid: process.pid };
  });
  const slow = setTimeout(() => console.log(`Tron takes long to quit. Still running:\n${programsAt(path.basename(profile))}`), 10_000);
  await app.close().finally(() => clearTimeout(slow));
  // On Windows a shell has started it, and that is gone sooner. Whoever starts Tron again finds what it still writes.
  for (const until = Date.now() + 10_000; isRunning(pid) && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 50));
}

function isRunning(pid: number) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

export const test = base.extend<AppFixture>({
  appEnv: [{}, { option: true }],
  appConfig: [{}, { option: true }],

  electronApp: async ({ appEnv, appConfig }, use) => {
    // Isolate test data from the user's real application data
    const profilePath = fs.mkdtempSync(path.join(__dirname, "../.test-profile-"));

    // Keep desktop tests local, including the first launch before page setup.
    const { TEST_PROVIDER: provider, TEST_MODEL: model, TEST_BASE_URL: baseUrl, TEST_API_KEY: apiKey } = process.env;
    const aiConfig = provider && model ? { provider, model, baseUrl, apiKey, contextWindow: 4000, maxAgentSteps: 100 } : undefined;
    fs.writeFileSync(path.join(profilePath, "tron.config.json"), JSON.stringify({
      webServer: { enabled: false }, desktopNotifications: false, theme: "dark", viewMode: "terminal", lastVersion: VERSION,
      ...(provider && aiConfig ? { ai: aiConfig, providerConfigs: { [provider]: aiConfig } } : {}),
      ...appConfig,
    }));

    const app = await launchTron(profilePath, appEnv);
    try {
      await use(app);
    } finally {
      await quitTron(app);
      // A shell that is just ending may still write its history.
      removeFolder(profilePath);
    }
  },

  page: async ({ electronApp }, use) => {
    const page = await electronApp.firstWindow();

    // Debug logging to catch hidden React crashes
    page.on("console", (msg) => console.log(`[Browser Console]: ${msg.text()}`));
    page.on("pageerror", (err) => console.log(`[Browser Error]: ${err.message}`));

    // The window's empty first document is loaded too.
    await page.waitForSelector("#root", { state: "attached" });

    // Dismiss onboarding wizard if it appears on first launch
    await dismissOnboarding(page);

    // Wait for the main UI to be ready
    await page.waitForSelector('[data-testid="tab-bar"]', { timeout: 15_000 });

    // If onboarding wizard is still visible (config file race — ConfigContext's initial
    // writeConfig may overwrite localStorage migration on first load), fix via IPC and reload
    const wizard = page.locator('[data-testid="onboarding-wizard"]');
    if (await wizard.isVisible().catch(() => false)) {
      await page.evaluate(async () => {
        await (window as any).electron?.ipcRenderer?.writeConfig?.({
          configured: true,
          tutorialCompleted: true,
          theme: "dark",
          viewMode: "terminal",
        });
      });
      await page.reload();
      await page.waitForSelector('[data-testid="tab-bar"]', { timeout: 15_000 });
    }

    await noteSlowCalls(page);
    await slowDown(page);
    await use(page);
  },
});

/** What the page asks, where the answer takes longer than a second or never comes. */
const noteSlowCalls = (page: Page) =>
  page.evaluate(() => {
    const { ipcRenderer } = window.electron!;
    const { invoke } = ipcRenderer;
    const calls = ((window as { __calls?: Map<number, string> }).__calls = new Map<number, string>());
    let count = 0;
    ipcRenderer.invoke = (channel, ...about) => {
      const call = ++count;
      const from = performance.now();
      calls.set(call, `${channel} still waits, since ${new Date().toLocaleTimeString()}`);
      const answer = invoke.call(ipcRenderer, channel, ...about);
      const done = () => {
        const took = Math.round(performance.now() - from);
        if (took < 1000) calls.delete(call);
        else calls.set(call, `${channel} took ${took} ms`);
      };
      Promise.resolve(answer).then(done, done);
      return answer;
    };
  });

/** For a failure on a machine that nobody can look at. */
async function tellWhatItShows(page: Page) {
  const calls = await page.evaluate(() => [...((window as { __calls?: Map<number, string> }).__calls?.values() ?? [])].slice(-30)).catch(() => []);
  console.log(`Slow calls:\n${calls.join("\n") || "none"}`);
  console.log(await terminalsOf(page).catch(String));
  console.log(`The page says:\n${await page.locator("body").ariaSnapshot({ timeout: 5_000 }).catch(String)}`);
}

/** What every terminal shows and how its output ends. */
const terminalsOf = (page: Page) =>
  page.evaluate(async () => {
    const ids = [...document.querySelectorAll<HTMLElement>("[data-pane-session]")].map((el) => el.dataset.paneSession!);
    const told = await Promise.all(
      [...new Set(ids)].map(async (id) => {
        const history: string = (await window.electron!.ipcRenderer.getHistory(id)) ?? "";
        return `Terminal ${id.slice(0, 8)} shows:\n${window.__tronScreen?.(id, 40)}\nIt was sent, at the end:\n${JSON.stringify(history.slice(-1200))}`;
      }),
    );
    return told.join("\n\n");
  });

export { expect } from "@playwright/test";
