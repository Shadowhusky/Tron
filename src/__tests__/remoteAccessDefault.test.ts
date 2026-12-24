import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const profile = vi.hoisted(() => ({ path: "" }));
vi.mock("electron", () => ({ app: { getPath: () => profile.path }, ipcMain: { handle: () => {} } }));

import { readWebServerConfig } from "../../electron/ipc/web-server";

const save = (text: string) => fs.writeFileSync(path.join(profile.path, "tron.config.json"), text);

beforeEach(() => {
  profile.path = fs.mkdtempSync(path.join(os.tmpdir(), "tron-remote-"));
});
afterEach(() => fs.rmSync(profile.path, { recursive: true, force: true }));

describe("remote access when Tron starts", () => {
  it("is off on a new install", () => {
    expect(readWebServerConfig()).toEqual({ enabled: false, port: 3888, expose: true, https: false });
  });

  it("stays on for someone who had Tron before and never touched it", () => {
    save(JSON.stringify({ theme: "dark", configured: true }));
    expect(readWebServerConfig()).toEqual({ enabled: true, port: 3888, expose: true, https: false });
  });

  it("does what the settings say", () => {
    save(JSON.stringify({ webServer: { enabled: false, port: 4000, expose: false } }));
    expect(readWebServerConfig()).toEqual({ enabled: false, port: 4000, expose: false, https: false });
    save(JSON.stringify({ webServer: { enabled: true, port: 4000, expose: false } }));
    expect(readWebServerConfig()).toEqual({ enabled: true, port: 4000, expose: false, https: false });
  });

  it("is off when the settings cannot be read", () => {
    save("{ not json");
    expect(readWebServerConfig().enabled).toBe(false);
  });
});
