import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page } from "@playwright/test";
import { expectScreen } from "./screen";
import { sel } from "./selectors";
import { homeAt, onWindows, quoted, removeFolder } from "./shell";

const CART = `import { priceOf, type Item } from "./price"

export interface Cart {
  items: Item[]
  discount: number
}

export function total(cart: Cart): number {
  let sum = 0
  for (const item of cart.items) {
    sum += priceOf(item) * item.count
  }
  return sum - sum * cart.discount
}

export function isEmpty(cart: Cart): boolean {
  return cart.items.length === 0
}
`;

/** A small project with a repository, in a folder of its own. */
export function makeProject(files: Record<string, string> = { "src/cart.ts": CART, "notes.md": "Prices are in euros.\n", "old.txt": "Not needed\n" }) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron-project-")));
  const top = path.join(base, "checkout");
  const at = (name: string) => path.join(top, name);
  const write = (name: string, content: string, tries = 10) => {
    fs.mkdirSync(path.dirname(at(name)), { recursive: true });
    try {
      fs.writeFileSync(at(name), content);
    } catch (error) {
      // On Windows a virus scanner can hold a file for a moment.
      if (!onWindows || !tries) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      write(name, content, tries - 1);
    }
  };
  const env = {
    PATH: process.env.PATH, ...homeAt(base), GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.org", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.org",
  };
  const git = (...args: string[]) => execFileSync("git", args, { cwd: top, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  for (const [name, content] of Object.entries(files)) write(name, content);
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "first");
  return {
    top, at, write, git,
    read: (name: string) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), "utf8") : null),
    clean: () => removeFolder(base),
  };
}

/** Goes to a folder in the terminal that is on screen, and waits until it is there. */
export async function goTo(page: Page, folder: string) {
  await expectScreen(page.locator(".xterm-screen").first()).toMatch(/[❯%$#>]\s*$/);
  await page.locator(sel.boxText).fill(`cd ${quoted(folder)}`);
  await page.locator(sel.boxText).press("Enter");
  await expect(page.locator(sel.cwdDisplay).first()).toContainText(path.basename(folder));
}
