import fs from "node:fs";
import path from "node:path";
import { launchTron, quitTron, test, expect, VERSION } from "../fixtures/app";
import { installClis } from "../helpers/cli";
import { startModel } from "../helpers/model";
import { sel } from "../helpers/selectors";
import { removeFolder } from "../helpers/shell";
import { expectInSight } from "../helpers/sight";
import { closeSettings, openProvider, openSettings } from "../helpers/settings";

const SECTIONS = ["models", "agent", "appearance", "machines", "remote-access", "shortcuts", "updates", "storage"];

test.describe("Settings", () => {
  test.beforeEach(async ({ page }) => {
    await openSettings(page);
  });

  test("every section opens", async ({ page }) => {
    for (const section of SECTIONS) {
      const nav = page.locator(sel.settingsNav(section));
      await nav.click();
      await expect(nav).toHaveAttribute("aria-current", "page");
      await expect(page.locator(sel.settingsPane).getByRole("heading", { level: 1 }).first()).toHaveText((await nav.innerText()).trim());
    }
  });

  test("the way back leads to the session", async ({ page }) => {
    await closeSettings(page);
    await expect(page.locator(".xterm:visible").first()).toBeVisible();
  });

  test("the look changes at once and is kept", async ({ page }) => {
    await openSettings(page, "appearance");
    for (const theme of ["light", "system", "modern", "dark"]) {
      await page.locator(sel.themeButton(theme)).click();
      await expect.poll(() => page.evaluate(() => localStorage.getItem("tron_theme"))).toBe(theme);
    }
  });

  test("a change right before the window goes is kept", async ({ page }) => {
    await openSettings(page, "agent");
    const names = page.getByTestId("toggle-aiTabTitles");
    const before = await names.getAttribute("aria-checked");
    // Sooner than anything is written, which takes a moment in case more changes follow.
    await Promise.all([
      page.waitForEvent("load"),
      names.evaluate((el: HTMLElement) => {
        el.click();
        setTimeout(() => location.reload(), 30);
      }),
    ]);
    await openSettings(page, "agent");
    await expect(names).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
  });

  test("when somebody removes the settings file, a new one never opens the computer to others", async ({ page }) => {
    const home = await page.evaluate(async () => (await window.electron.ipcRenderer.getSystemPaths()).home);
    const file = path.join(path.dirname(home), "tron.config.json");
    // What the start writes is through once this is there.
    await openSettings(page, "appearance");
    await page.locator(sel.themeButton("light")).click();
    const written = () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null);
    await expect.poll(written).toMatchObject({ theme: "light" });
    fs.rmSync(file);
    await page.locator(sel.themeButton("dark")).click();
    await expect.poll(written).toMatchObject({ theme: "dark", webServer: { enabled: false } });
  });

  test("a provider that needs a key asks for one, a server asks for its address", async ({ page }) => {
    const anthropic = await openProvider(page, "anthropic");
    await expect(anthropic.locator(sel.apiKeyInput)).toBeVisible();
    await expect(anthropic.locator(sel.baseUrlInput)).toHaveCount(0);

    const server = await openProvider(page, "openai-compat");
    await expect(server.locator(sel.baseUrlInput)).toBeVisible();
    await expect(server.locator(sel.apiKeyInput)).toBeVisible();
  });

  test("a server that was off when its address was saved is found once it runs", async ({ page }) => {
    const { address, stop } = await startModel([]);
    stop();
    const row = await openProvider(page, "openai-compat");
    await row.locator(sel.baseUrlInput).fill(address);
    await row.locator(sel.baseUrlConfirm).click();
    await expect(row).toContainText("Saved, but nothing answers there yet.", { timeout: 15_000 });
    const model = await startModel(["late-model"], undefined, Number(new URL(address).port));
    try {
      await expect(row.locator(sel.modelSelect)).toBeVisible({ timeout: 20_000 });
      await row.locator(sel.useProvider("openai-compat")).click();
      await expect(row.locator(sel.modelSelect)).toContainText("late-model");
      await expect(row).toContainText("In use");
    } finally {
      model.stop();
    }
  });

  test("nothing moves away from under a press while a list opens", async ({ page, electronApp }) => {
    await electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1000, 620));
    const row = page.locator(sel.provider("anthropic")).locator("button.provider-name");
    const last = page.locator(sel.provider("anthropic-compat"));
    const { x, y, height } = (await row.boundingBox())!;
    await page.mouse.move(x + 60, y + height / 2);
    await page.mouse.down();
    await page.locator(sel.moreProviders).evaluate((el: HTMLElement) => el.click());
    await expect(last).toBeVisible();
    await page.waitForTimeout(1500); // it opens, and would scroll after that
    expect(Math.abs((await row.boundingBox())!.y - y)).toBeLessThan(2); // a pressed row shrinks a little
    await page.mouse.up();
    await expect(row).toHaveAttribute("aria-expanded", "true");
  });

  test("what was typed stays when another row is opened, and is not saved", async ({ page }) => {
    const stored = () => page.evaluate(() => localStorage.getItem("tron_ai_config"));
    const before = await stored();
    let row = await openProvider(page, "anthropic");
    await row.locator(sel.apiKeyInput).fill("test-draft");
    await openProvider(page, "openai");
    row = await openProvider(page, "anthropic");
    await expect(row.locator(sel.apiKeyInput)).toHaveValue("test-draft");
    expect(await stored()).toEqual(before);
  });
});

test("Claude Code and Codex offer the models that they have", async () => {
  const profile = fs.mkdtempSync(path.join(import.meta.dirname, "../.test-profile-"));
  const { env } = installClis(path.join(profile, "home"));
  const ai = { provider: "codex-cli", model: "default" };
  fs.writeFileSync(path.join(profile, "tron.config.json"), JSON.stringify({
    configured: true, tutorialCompleted: true, webServer: { enabled: false }, lastVersion: VERSION, ai, providerConfigs: { "codex-cli": ai },
  }));
  const app = await launchTron(profile, env);
  try {
    const page = await app.firstWindow();
    await openSettings(page);
    for (const [id, models] of [["codex-cli", ["Default model", "GPT-9-Sol"]], ["claude-code", ["Default model", "Opus 9"]]] as const) {
      // The one in use is always open.
      const row = id === ai.provider ? page.locator(sel.provider(id)) : await openProvider(page, id);
      await row.getByTestId("cli-model-select").click();
      await expect(page.locator(".model-menu [role=option]")).toHaveText([...models]);
      await expectInSight(page, `the open list of ${id}`);
      await page.keyboard.press("Escape");
    }
  } finally {
    await quitTron(app);
    removeFolder(profile);
  }
});
