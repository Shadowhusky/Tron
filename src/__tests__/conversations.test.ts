import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../constants/ipc";
import { actInApp, actHere, conversationFor, hostConversation, lookAgain, mirrorConversation, noDeviceLooks, tellDevices, type Acts } from "../services/conversations";
import { pictureFromApp } from "../services/conversationPictures";
import type { AgentStep, AttachedImage } from "../types";
import type { Conversation } from "../utils/conversation";

/** The app and a device in one, with a wire between them that can lose what it carries. */
const wire = { heard: (() => {}) as (data: unknown) => void, lost: false, down: false, loads: 0, whole: 0, slow: 0, sent: 0 };
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value ?? null));
const ipcRenderer = {
  on: (_channel: string, listener: (data: unknown) => void) => void (wire.heard = listener),
  send: (channel: string, data: unknown) => {
    wire.sent += JSON.stringify(data).length;
    if (channel === IPC.APP_CONVERSATION_CHANGED && !wire.lost) wire.heard(plain(data));
  },
  invoke: async (channel: string, { sessionId, act, about, since }: { sessionId: string; act: keyof Acts; about: unknown; since: number }) => {
    if (wire.down) throw new Error("Open that terminal first.");
    wire.sent += JSON.stringify(about ?? null).length;
    if (channel === IPC.APP_ACT) return plain(actHere(sessionId, act, plain(about)));
    wire.loads++;
    const all = plain(conversationFor(sessionId, since));
    wire.sent += JSON.stringify(all).length;
    if ("conversation" in all) wire.whole++;
    if (wire.slow) await new Promise((done) => setTimeout(done, wire.slow));
    return all;
  },
};

const base64In = async (blob: Blob) => Buffer.from(await blob.arrayBuffer()).toString("base64");
/** What the server does with pictures, beside the socket. */
const beside = async (address: string, { method, body }: { method: string; body?: Blob }) => {
  if (wire.down) throw new Error("no connection");
  const { sessionId, at, name, width, height } = Object.fromEntries(new URL(address, "http://tron").searchParams);
  if (method === "POST") {
    return Response.json({ at: actHere(sessionId, "bring", { name, mediaType: body!.type, base64: await base64In(body!), width: Number(width), height: Number(height) }) });
  }
  try {
    const { base64, mediaType } = actHere(sessionId, "picture", at) as AttachedImage;
    return new Response(Buffer.from(base64, "base64"), { headers: { "content-type": mediaType } });
  } catch {
    return new Response("{}", { status: 404 });
  }
};

const step = (name: string, output: string): AgentStep => ({ step: name, output });
const PICTURE: AttachedImage = { base64: Buffer.from("a picture ".repeat(9_000)).toString("base64"), mediaType: "image/png", name: "login.png", width: 800, height: 600 };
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
    vi.stubGlobal("fetch", beside);
    Object.assign(wire, { lost: false, down: false, loads: 0, whole: 0, slow: 0, sent: 0 });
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

  let seed = 7;
  const chance = (of: number) => (seed = (seed * 16807) % 2147483647) % of;
  const anything = (i: number): Partial<Conversation> => {
    const { thread } = app;
    const last = thread.at(-1);
    return [
      () => ({ thread: [...thread, step(["separator", "thought", "executed", "streaming"][chance(4)], `step ${i}`)] }),
      () => ({ thread: [...thread, step("executed", `one ${i}`), step("executed", `two ${i}`)] }),
      () => ({ thread: last ? [...thread.slice(0, -1), { ...last, output: `${last.output} and ${i}` }] : thread }),
      () => ({ thread: thread.slice(0, -1 - chance(3)) }),
      () => ({ thread: thread.filter((_, at) => at !== chance(thread.length || 1)) }),
      () => ({ thread: thread.map((one, at) => (at === chance(thread.length || 1) ? { ...one, step: "executed" } : one)) }),
      () => ({ running: !app.running, pending: chance(2) ? { command: `rm ${i}` } : null }),
      () => ({ queue: chance(2) ? [...app.queue, { id: String(i), type: "agent" as const, content: "more" }] : app.queue.slice(1) }),
    ][chance(8)]();
  };

  it("is the same in both, whatever happens in it", async () => {
    change({ thread: [step("separator", "Before anybody looked")] });
    await look();
    expect(device).toEqual(app);
    for (let i = 0; i < 400; i++) {
      change(anything(i));
      expect(device).toEqual(app);
    }
    expect(wire.loads).toBe(1);
  });

  it("goes on where a device has left it, without everything from before", async () => {
    change({ thread: Array.from({ length: 30 }, (_, i) => step("executed", `long ago ${i}`)) });
    await look();
    for (let i = 0; i < 300; i++) {
      wire.lost = true;
      for (let missed = chance(12); missed >= 0; missed--) change(anything(i));
      wire.lost = false;
      lookAgain("a");
      await vi.advanceTimersByTimeAsync(0);
      expect(device).toEqual(app);
      change(anything(i));
      await vi.advanceTimersByTimeAsync(0);
      expect(device).toEqual(app);
    }
    expect(wire.whole).toBe(1);
  });

  it("begins again with everything after the app was loaded again", async () => {
    change({ thread: [step("separator", "Before")] });
    await look();
    noDeviceLooks("a");
    await vi.advanceTimersByTimeAsync(5);
    change({ thread: [step("separator", "Behind")] });
    wire.heard({ id: "a" });
    await vi.advanceTimersByTimeAsync(0);
    expect(device).toEqual(app);
    expect(wire.whole).toBe(2);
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

  it("leaves pictures in the app until a device shows them", async () => {
    const asked = { ...step("separator", "What is wrong here?"), payload: { images: [PICTURE] } };
    change({ thread: [asked], queue: [{ id: "1", type: "agent", content: "And here?", images: [{ ...PICTURE, name: "second.png" }] }] });
    await look();
    const [shown] = device!.thread[0].payload.images as AttachedImage[];
    expect(shown).toEqual({ ...PICTURE, base64: "", at: expect.any(String) });
    change({ thread: [...app.thread, step("done", "The button.")] });
    expect(wire.sent).toBeLessThan(3_000);

    const blob = await pictureFromApp("a", shown.at!);
    expect([blob.type, await base64In(blob)]).toEqual([PICTURE.mediaType, PICTURE.base64]);
    await expect(pictureFromApp("a", device!.queue[0].images![0].at!)).resolves.toMatchObject({ type: "image/png" });
    await expect(pictureFromApp("a", "nothing")).rejects.toThrow();
    // Asked again with the same picture, only its name goes back.
    await actInApp("a", "ask", { prompt: "Look again", images: [shown] });
    expect(acted).toEqual([["ask", { prompt: "Look again", images: [PICTURE] }]]);
    expect(wire.sent).toBeLessThan(3_000);
  });

  it("brings what a device sends along beside everything else, and does not send it back", async () => {
    await look();
    await actInApp("a", "ask", { prompt: "What is this?", images: [PICTURE] });
    const [[, { images }]] = acted as [string, { images: AttachedImage[] }][];
    expect(images).toEqual([PICTURE]);
    change({ thread: [{ ...step("separator", "What is this?"), payload: { images } }] });
    expect(wire.sent).toBeLessThan(3_000);
    const [shown] = device!.thread[0].payload.images as AttachedImage[];
    wire.down = true;
    // This device had it all along.
    expect(await base64In(await pictureFromApp("a", shown.at!))).toBe(PICTURE.base64);
    await expect(actInApp("a", "ask", { prompt: "Lost", images: [PICTURE] })).rejects.toThrow();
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
