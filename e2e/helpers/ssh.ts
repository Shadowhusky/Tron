import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { startComputer } from "../../src/__tests__/fixtures/computer";
import { expect } from "../fixtures/app";
import { sel } from "./selectors";
import { removeFolder } from "./shell";

/**
 * A computer whose terminal shows `screen` and only keeps what is `typed`, or with `keeps` has a real shell that goes on
 * when the connection is gone. See startComputer. `leave` ends every connection, and no new one comes about.
 */
export async function startMachine(screen: string, password?: string, keeps = false) {
  let typed = "";
  const computer = await startComputer({
    password,
    keeps,
    onShell(terminal) {
      terminal.on("data", (keys: Buffer) => (typed += keys));
      terminal.write(screen.replace(/\n/g, "\r\n"));
    },
  });
  const at = (name: string) => path.join(computer.home, name);
  return {
    ...computer,
    at,
    address: `sam@127.0.0.1:${computer.port}`,
    write(name: string, text: string) {
      fs.mkdirSync(path.dirname(at(name)), { recursive: true });
      fs.writeFileSync(at(name), text);
    },
    read: (name: string) => (fs.existsSync(at(name)) ? fs.readFileSync(at(name), "utf8") : null),
    typed: () => typed,
    leave: computer.breakNetwork,
    async stop() {
      await computer.stop();
      await removeFolder(computer.home);
    },
  };
}

/** Connects like a person who sees the machine for the first time. */
export async function connectTo(page: Page, address: string) {
  await page.locator(sel.connectMachine).click();
  await page.locator(sel.remoteAddress).fill(address);
  await page.keyboard.press("Enter");
  await page.locator(sel.hostKey).getByRole("button", { name: /It matches/ }).click();
  await expect(page.locator(sel.connectPage)).toBeHidden();
}
