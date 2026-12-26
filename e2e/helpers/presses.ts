import type { ElectronApplication, Page } from "@playwright/test";
import { sel } from "./selectors";

/** What a press may change: the page without its numbers, what fields hold, where the focus and the scroll are. */
const look = (page: Page) =>
  page.evaluate(() => {
    const copy = document.body.cloneNode(true) as HTMLElement;
    copy.querySelectorAll(".xterm, script, style").forEach((el) => el.remove());
    // A row that is only highlighted has not answered yet.
    copy.querySelectorAll("[data-here]").forEach((el) => el.removeAttribute("data-here"));
    const fields = [...document.querySelectorAll<HTMLInputElement>("input, textarea, select")].map((el) => (el.type === "checkbox" || el.type === "radio" ? el.checked : el.value));
    const at = document.activeElement as HTMLElement | null;
    const scrolls = [...document.querySelectorAll("*")].filter((el) => el.scrollTop).map((el) => Math.round(el.scrollTop));
    return JSON.stringify([copy.innerHTML.replace(/\d+/g, "#"), fields, at?.matches("input, textarea") ? at.outerHTML.slice(0, 80) : "", scrolls, document.documentElement.className, location.href]);
  });

const BUTTONS = "button, a[href], [role=button], [role=option], [role^=menuitem], [role=switch], summary";
/** What leads to where one is already, or chooses what is chosen, has nowhere to go. */
const SETTLED = "[aria-current], [aria-checked=true]:not([role=switch], [role=menuitemcheckbox])";
/**
 * Every button that can be seen, pressed near its right end, with a name to find it by. An open dialog has the page for
 * itself. The one that is `wanted` comes into view if a list hides it.
 */
const buttons = (page: Page, wanted = "") =>
  page.evaluate(([all, settled, wanted]) => {
    const names = new Map<string, number>();
    const dialog = [...document.querySelectorAll<HTMLElement>("[aria-modal=true], dialog:modal")].filter((el) => el.checkVisibility()).at(-1);
    return [...document.querySelectorAll<HTMLElement>(all)].flatMap((el) => {
      if (el.closest(`.xterm, [inert], ${settled}`) || (dialog && !dialog.contains(el)) || (el as HTMLButtonElement).disabled || !el.checkVisibility({ opacityProperty: false, visibilityProperty: true })) return [];
      let box = el.getBoundingClientRect();
      if (box.width < 4 || box.height < 4) return [];
      const label = `${el.className || el.tagName.toLowerCase()} | ${(el.getAttribute("aria-label") || el.innerText || el.title || "").replace(/\s+/g, " ").trim().slice(0, 50)}`;
      const n = names.get(label) ?? 0;
      names.set(label, n + 1);
      const name = `${label} #${n}`;
      if (name === wanted) {
        el.scrollIntoView({ block: "nearest" });
        box = el.getBoundingClientRect();
      }
      const [x, y] = [box.right - Math.min(12, box.width / 4), box.top + box.height / 2];
      const hit = document.elementFromPoint(x, y);
      // These come and go, and whoever wants what lies under them closes them first.
      const above = hit?.closest("[role=menu], [role=dialog], search");
      if (above && !above.contains(el)) return [];
      return [{ name, x, y, own: !!hit && (el.contains(hit) || hit.closest(all) === el), seen: y < innerHeight && y > 0 && x > 0 && x < innerWidth }];
    });
  }, [BUTTONS, SETTLED, wanted] as const);

/**
 * The robot presses whatever it finds, also what stops the program at a port or opens other programs. That is fine on a
 * machine that is thrown away afterwards, and nowhere else.
 */
export const mayPress = !!process.env.GITHUB_ACTIONS && process.platform === "linux";
export const TAKES_MS = 25 * 60_000;

export type Screens = Record<string, (page: Page) => Promise<unknown>>;

interface Robot {
  /** Back to how it was before the last press. */
  again: () => Promise<unknown>;
  /** What the presses did that nobody can see, like a copy. */
  did?: () => Promise<string[]>;
  touch?: boolean;
}

/** Presses every button of every screen, each on a fresh one, and answers those that did nothing. */
export async function pressEverything(page: Page, screens: Screens, { again, did = async () => [], touch }: Robot) {
  const silent: string[] = [];
  let pressed = 0;
  // A page with a working agent asks before it reloads. Tron answers that itself, and may have done so already.
  page.on("dialog", (dialog) => void dialog.accept().catch(() => {}));
  const note = (what: string) => (silent.push(what), console.log(`SILENT ${what}`));
  for (const [screen, open] of Object.entries(screens)) {
    const fresh = async () => {
      await again();
      await page.locator(sel.box).first().waitFor({ timeout: 20_000 });
      await page.waitForTimeout(400);
      await open(page);
      await page.waitForTimeout(600);
    };
    try {
      await fresh();
    } catch (error) {
      note(`${screen} does not open: ${String(error).split("\n")[0]}`);
      continue;
    }
    const names = (await buttons(page)).filter(({ seen }) => seen).map(({ name }) => name);
    let isUsed = false;
    for (const name of names) {
      // These would end the test, or the program under it.
      if (/^window-|Quit|Restart now/.test(name)) continue;
      if (isUsed) await fresh().catch(() => fresh());
      isUsed = false;
      const at = (await buttons(page, name)).find((one) => one.name === name);
      if (!at) {
        isUsed = true;
        continue;
      }
      if (!at.own) {
        note(`${screen}: ${name}, something lies over it`);
        continue;
      }
      await did();
      if (!touch) await page.mouse.move(at.x, at.y);
      await page.waitForTimeout(120);
      const before = await look(page);
      if (touch) await page.touchscreen.tap(at.x, at.y);
      else await page.mouse.click(at.x, at.y);
      pressed++;
      const after = () => look(page).catch(() => "gone");
      await page.waitForTimeout(300);
      if ((await after()) === before) await page.waitForTimeout(900);
      if ((await after()) !== before) isUsed = true;
      else if (!(await did()).length) note(`${screen}: ${name}`);
    }
    console.log(`${screen}: ${names.length} buttons`);
  }
  console.log(`${pressed} presses, silent: ${silent.join("; ") || "none"}`);
  return silent;
}

/** Nothing leaves the test, and no window of the system opens. Answers what would have happened since it was asked last. */
export async function keepQuiet(app: ElectronApplication) {
  await app.evaluate(({ shell, dialog, clipboard }) => {
    const did = ((globalThis as { did?: string[] }).did ??= []);
    const note = (what: string, answer: unknown) => async (...args: unknown[]) => (did.push(`${what} ${String(args[0]).slice(0, 80)}`), answer);
    Object.assign(shell, { openExternal: note("opens", undefined), openPath: note("opens", ""), showItemInFolder: note("shows", undefined) });
    Object.assign(dialog, { showOpenDialog: note("asks for a file", { canceled: true, filePaths: [] }), showSaveDialog: note("asks where to save", { canceled: true }), showMessageBox: note("asks", { response: 0 }) });
    // "Reload Tron?" while an agent works. Nobody is there to answer, and everything would wait for that.
    dialog.showMessageBoxSync = () => 0;
    clipboard.writeText = async (text: string) => void did.push(`copies ${text.slice(0, 40)}`);
  });
  return () => app.evaluate(() => ((globalThis as { did?: string[] }).did ?? []).splice(0));
}

/** The app like one that was just set up, with a model and two saved machines, whatever the last press did. */
export async function startAfresh(page: Page, version: string, address: string) {
  await page.evaluate(
    async ([version, address]) => {
      const ipc = window.electron!.ipcRenderer;
      document.querySelectorAll<HTMLElement>("[data-pane-session]").forEach((el) => ipc.send("terminal.close", el.dataset.paneSession));
      // What the page has to save itself is written by then.
      await new Promise((done) => setTimeout(done, 500));
      await ipc.writeConfig({
        configured: true, tutorialCompleted: true, theme: "dark", webServer: { enabled: false }, desktopNotifications: false, lastVersion: version,
        ai: { provider: "openai-compat", model: "some-model", baseUrl: address },
        providerConfigs: { "openai-compat": { model: "some-model", baseUrl: address } },
      });
      await ipc.writeSessions({ _discardLayout: true });
      await ipc.invoke("ssh.profiles.write", [
        { id: "a", name: "studio", host: "127.0.0.1", port: 9, username: "dev", authMethod: "password", savedPassword: "x" },
        { id: "b", name: "attic", host: "127.0.0.1", port: 9, username: "sam", authMethod: "password" },
      ]);
      localStorage.clear();
      localStorage.setItem("tron_configured", "true");
      localStorage.setItem("tron_tutorial_completed", "true");
    },
    [version, address] as const,
  );
  await page.reload();
}
