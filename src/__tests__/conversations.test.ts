import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../constants/ipc";
import { actInApp, actHere, conversationFor, hostConversation, lookAgain, mirrorConversation, noDeviceLooks, tellDevices, type Acts } from "../services/conversations";
import type { AgentStep } from "../types";
import type { Conversation } from "../utils/conversation";

/** The app and a device in one, with a wire between them that can lose what it carries. */
const wire = { heard: (() => {}) as (data: unknown) => void, lost: false, down: false, loads: 0, slow: 0 };
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value ?? null));
const ipcRenderer = {
  on: (_channel: string, listener: (data: unknown) => void) => void (wire.heard = listener),
  send: (channel: string, data: unknown) => void (channel === IPC.APP_CONVERSATION_CHANGED && !wire.lost && wire.heard(plain(data))),
  invoke: async (channel: string, { sessionId, act, about }: { sessionId: string; act: keyof Acts; about: unknown }) => {
    if (wire.down) throw new Error("Open that terminal first.");
    if (channel === IPC.APP_ACT) return plain(actHere(sessionId, act, plain(about)));
    wire.loads++;
    const all = plain(conversationFor(sessionId));
    if (wire.slow) await new Promise((done) => setTimeout(done, wire.slow));
    return all;
  },
};

const step = (name: string, output: string): AgentStep => ({ step: name, output });
const EMPTY: Conversation = { thread: [], running: false, thinking: false, pending: null, replying: false, always: false, thinks: true, queue: [], paused: false, model: { provider: "ollama", model: "small" }, abilities: null, open: false, made: {} };

describe("one conversation, in the app and on a device", () => {
  let app = EMPTY;
  let device: Conversation | undefined;
  const acted: unknown[] = [];
  const stops: (() => void)[] = [];
  const change = (more: Partial<Conversation>) => {
    app = { ...app, ...more };
    tellDevices("a");
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { electron: { ipcRenderer } });
    Object.assign(wire, { lost: false, down: false, loads: 0, slow: 0 });
    app = EMPTY;
    device = undefined;
    acted.length = 0;
    stops.push(hostConversation("a", { now: () => app, act: (act, about) => (acted.push([act, about]), act === "ask") }));
  });
  afterEach(() => {
    noDeviceLooks("a");
    for (const stop of stops.splice(0)) stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const look = async () => {
    stops.push(mirrorConversation("a", (now) => (device = now)));
    await vi.advanceTimersByTimeAsync(0);
  };

  it("is the same in both, whatever happens in it", async () => {
    change({ thread: [step("separator", "Before anybody looked")] });
    await look();
    expect(device).toEqual(app);
    let seed = 7;
    const chance = (of: number) => (seed = (seed * 16807) % 2147483647) % of;
    for (let i = 0; i < 400; i++) {
      const { thread } = app;
      const last = thread.at(-1);
      const next = [
        () => ({ thread: [...thread, step(["separator", "thought", "executed", "streaming"][chance(4)], `step ${i}`)] }),
        () => ({ thread: last ? [...thread.slice(0, -1), { ...last, output: `${last.output} and ${i}` }] : thread }),
        () => ({ thread: thread.slice(0, -1 - chance(3)) }),
        () => ({ thread: thread.map((one, at) => (at === chance(thread.length || 1) ? { ...one, step: "executed" } : one)) }),
        () => ({ running: !app.running, pending: chance(2) ? { command: `rm ${i}` } : null }),
        () => ({ queue: chance(2) ? [...app.queue, { id: String(i), type: "agent" as const, content: "more" }] : app.queue.slice(1) }),
      ][chance(6)]();
      change(next);
      expect(device).toEqual(app);
    }
    expect(wire.loads).toBe(1);
  });

  it("is asked for again once a change has got lost or the connection was gone", async () => {
    await look();
    wire.lost = true;
    change({ thread: [step("separator", "Lost")] });
    expect(device!.thread).toEqual([]);
    wire.lost = false;
    change({ running: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(device).toEqual(app);

    wire.lost = wire.down = true;
    change({ running: false });
    lookAgain("a");
    await vi.advanceTimersByTimeAsync(4_000);
    wire.lost = wire.down = false;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(device).toEqual(app);
  });

  it("misses nothing that happens while everything is on its way", async () => {
    wire.slow = 300;
    await look();
    change({ thread: [step("separator", "Asked meanwhile")] });
    change({ running: true });
    expect(device).toBeUndefined();
    await vi.advanceTimersByTimeAsync(300);
    expect(device).toEqual(app);
    expect(wire.loads).toBe(1);
  });

  it("costs nothing while no device looks", async () => {
    const send = vi.spyOn(ipcRenderer, "send");
    change({ running: true });
    expect(send).not.toHaveBeenCalled();
    await look();
    change({ running: false });
    expect(send).toHaveBeenCalledTimes(1);
    noDeviceLooks("a");
    // What somebody held there to change it is free again.
    expect(acted).toEqual([["queue", { does: "hold", id: null }]]);
    change({ running: true });
    expect(send).toHaveBeenCalledTimes(1);
    send.mockRestore();
  });

  it("passes on what somebody does on the device, and says whether it was taken", async () => {
    await look();
    expect(await actInApp("a", "ask", { prompt: "Fix the login" })).toBe(true);
    await actInApp("a", "answer", { answer: "deny", command: "rm -rf build" });
    expect(acted).toEqual([["ask", { prompt: "Fix the login" }], ["answer", { answer: "deny", command: "rm -rf build" }]]);
    await expect(actInApp("b", "ask", { prompt: "Nobody is there" })).rejects.toThrow("closed in the app");
  });
});
