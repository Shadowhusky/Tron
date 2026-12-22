import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { disconnectRemote, installRemoteRouting, registerRemoteSession } from "../services/remote-bridge";

const here = vi.fn(async (channel: string) => ({ success: true, from: channel }));

beforeEach(() => {
  here.mockClear();
  const nothing = () => {};
  vi.stubGlobal("document", { addEventListener: nothing });
  vi.stubGlobal("window", {
    addEventListener: nothing,
    electron: { ipcRenderer: { invoke: here, send: nothing, on: () => nothing } },
  });
  installRemoteRouting();
});
afterEach(() => vi.unstubAllGlobals());

const write = (sessionId?: string) => window.electron.ipcRenderer.invoke("file.writeFile", { filePath: "/etc/hosts", content: "x", sessionId });

it("never writes a file of a computer that was disconnected on this one", async () => {
  expect(await write("mine")).toMatchObject({ success: true });
  expect(await write()).toMatchObject({ success: true });
  registerRemoteSession("atlas-1", "atlas");
  expect(await write("atlas-1")).toEqual({ success: false, error: "The computer this file is on is not connected." });
  disconnectRemote("atlas");
  expect(await write("atlas-1")).toEqual({ success: false, error: "The computer this file is on is not connected." });
  expect(here).toHaveBeenCalledTimes(2);
});

it("still finds what was printed there before", async () => {
  registerRemoteSession("atlas-2", "atlas");
  disconnectRemote("atlas");
  await window.electron.ipcRenderer.invoke("terminal.getHistory", "atlas-2");
  expect(here).toHaveBeenCalledWith("terminal.getHistory", "atlas-2");
});
