import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProgramSays } from "../../shared/programSays.cjs";
import { callDevices } from "../../server/callDevices";
import { startPushService } from "./fixtures/pushService";

let service: Awaited<ReturnType<typeof startPushService>>;
let isAtComputer: boolean;
let kept: unknown;
let caller: ReturnType<typeof callDevices>;
const file = { read: async () => kept, update: async (change: (value: unknown) => unknown) => ((kept = change(kept)), true) };
const owners: Record<string, string> = { "own-1": "phone.main", "own-2": "laptop.main" };

beforeEach(async () => {
  isAtComputer = false;
  kept = undefined;
  service = await startPushService();
  caller = callDevices({ file: file as never, host: "Studio Mac", ownerOf: (id) => owners[id], isSomebodyHere: async () => isAtComputer });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  service.end();
});

const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);
/** The network does not know the clock of the test. */
const calls = async (many: number) => {
  for (const until = performance.now() + 3000; service.got.length < many && performance.now() < until; ) await new Promise((resolve) => setImmediate(resolve));
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
  return service.got.map(({ to }) => to);
};
const ORIGIN = "https://studio.tail1234.ts.net:3888";
const wants = (name: string) => ({ ...service.browser(name).subscription, origin: `${ORIGIN}/x` });
const app = (state: "idle" | "working" | "waiting") => caller.heardApp([{ id: "a", name: "Fix the login", working: state === "working", needsYou: state === "waiting" }]);

describe("a device", () => {
  it("is called about the app's sessions once it has asked for it, in words that only it can read", async () => {
    const phone = service.browser("phone");
    expect(await caller.channels["calls.key"](undefined, "phone")).toMatch(/^[\w-]{87}$/);
    app("working");
    await pass(20);
    app("waiting");
    await pass(4);
    expect(await calls(0)).toEqual([]);

    await caller.channels["calls.want"]({ ...phone.subscription, origin: ORIGIN }, "phone");
    expect(await caller.channels["calls.wanted"](undefined, "phone")).toBe(true);
    expect(await caller.channels["calls.wanted"](undefined, "laptop")).toBe(false);
    app("working");
    await pass(20);
    app("waiting");
    await pass(4);
    expect(await calls(1)).toEqual(["phone"]);
    expect(phone.read(service.got[0].body)).toEqual({
      web_push: 8030,
      notification: { title: "Fix the login", body: "Needs you on Studio Mac", navigate: "https://studio.tail1234.ts.net:3888/#session=a", tag: "a", renotify: true, app_badge: "1" },
      app_badge: "1",
    });
    app("working");
    await pass(20);
    app("idle");
    await pass(4);
    expect(await calls(2)).toHaveLength(2);
    expect(phone.read(service.got[1].body)).toMatchObject({ notification: { body: "Has finished on Studio Mac" }, app_badge: "0" });
  });

  it("is not called while somebody is at the computer, or can see it", async () => {
    await caller.channels["calls.want"](wants("phone"), "phone");
    isAtComputer = true;
    app("working");
    await pass(20);
    app("waiting");
    await pass(100);
    expect(await calls(0)).toEqual([]);
    isAtComputer = false;
    caller.page("phone.main", { visible: true });
    await pass(100);
    expect(await calls(0)).toEqual([]);
    // Somebody who has just typed on another device is still there.
    caller.page("phone.main", { visible: false });
    caller.page("laptop.main", { visible: true, touched: true });
    await pass(40);
    expect(await calls(0)).toEqual([]);
    await pass(40);
    expect(await calls(1)).toEqual(["phone"]);
  });

  it("hears only of its own sessions besides those of the app", async () => {
    for (const name of ["phone", "laptop"]) await caller.channels["calls.want"](wants(name), name);
    const says = new ProgramSays();
    const hears = (text: string) => says.hear(text) && caller.heard("own-1", says.agent);
    hears("\x1b]1337;TronBlockStart;1;1;claude\x07\x1b]0;◐ Fix the login\x07");
    await pass(30);
    hears("\x1b]7501;state=blocked:kind=permission\x07");
    await pass(4);
    expect(await calls(1)).toEqual(["phone"]);
    caller.closed("own-1");
    app("working");
    await pass(20);
    app("waiting");
    await pass(4);
    expect((await calls(3)).slice(1).sort()).toEqual(["laptop", "phone"]);
  });

  it("is forgotten when it wants no calls any more, or is removed", async () => {
    await caller.channels["calls.want"](wants("phone"), "phone");
    service.status = 410;
    app("working");
    await pass(20);
    app("waiting");
    await pass(4);
    expect(await calls(1)).toEqual(["phone"]);
    await vi.waitFor(async () => expect(await caller.channels["calls.wanted"](undefined, "phone")).toBe(false));
    await caller.channels["calls.want"](wants("phone"), "phone");
    await caller.forget("phone");
    expect(await caller.channels["calls.wanted"](undefined, "phone")).toBe(false);
  });

  it.each([
    ["nothing", undefined],
    ["an address without HTTPS", { endpoint: "http://192.168.1.4/x" }],
    ["no keys", { keys: {} }],
    ["half a key", { keys: { p256dh: "AAAA", auth: "AAAA" } }],
    ["no page", { origin: "" }],
  ])("has to give a whole address, not %s", async (_, wrong) => {
    const about = wrong && { ...wants("phone"), ...wrong };
    await expect(caller.channels["calls.want"](about, "phone")).rejects.toThrow("no address");
  });
});

describe("what the computer knows of an agent", () => {
  const after = (...texts: string[]) => {
    const says = new ProgramSays();
    texts.forEach((text) => says.hear(text));
    return says.agent;
  };
  const title = (text: string) => `\x1b]0;${text}\x07`;
  const report = (text: string) => `\x1b]7501;${text}\x07`;

  it("comes from its title and its reports, until the prompt is back", () => {
    expect(after("$ ls\r\n", title("~/harbor"))).toBeNull();
    expect(after(title("◐ Fix the login"))).toEqual({ working: true, needsYou: false, title: "Fix the login" });
    expect(after(title("⠋ harbor"), title("harbor"))).toEqual({ working: false, needsYou: false, title: "harbor" });
    expect(after(title("✳ Fix the login"), report("state=working"))).toMatchObject({ working: true });
    // A server that it has started goes on, and the agent itself is done.
    expect(after(report("state=done"), report("state=working:id=task/1"))).toMatchObject({ working: false, needsYou: false });
    expect(after(report("state=working"), report("state=blocked:kind=question:id=task/1"))).toMatchObject({ working: false, needsYou: true });
    expect(after(title("◐ Fix the login"), "\x1b]1337;TronBlockEnd;0\x07")).toBeNull();
  });
});
