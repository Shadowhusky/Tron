import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { GoesOn } = createRequire(import.meta.url)("../../shared/goesOn.cjs") as typeof import("../../shared/goesOn.cjs");
type Said = import("../../shared/transcript.cjs").Said;

/** An agent with a conversation in a session. It takes what is typed like Claude Code, whose menu Escape closes. */
function agent(key: string) {
  const said: Partial<Said>[] = [{ asks: { text: "Build it", pictures: [] } }];
  const typed: string[] = [];
  let menu = false;
  return {
    key, said, typed,
    limits: (until: number, hasMenu = false, more = {}) => (said.push({ fails: "You've hit your 5-hour limit", limit: { kind: "five_hour", until, ...more } }), (menu = hasMenu)),
    type(data: string) {
      typed.push(data);
      if (data === "\x1b") menu = false;
      else if (data.includes("continue") && !menu) said.push({ asks: { text: "continue", pictures: [] } });
      else menu = false;
    },
  };
}

describe("an agent that has reached its limit", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "tron-goes-on-"));
  const file = path.join(folder, "goes-on.json");
  let agents: Map<string, ReturnType<typeof agent>>;
  const made: InstanceType<typeof GoesOn>[] = [];
  const told: Record<string, number>[] = [];
  const wrote = new Map<string, number>();
  const screens = new Map<string, string>();
  const goesOn = () => {
    const it = new GoesOn(() => file, {
      said: async (id, have) => {
        const { key, said } = agents.get(id) ?? {};
        return key ? { key, from: 0, to: said!.length, said: said!.slice(have?.to ?? 0) as Said[] } : null;
      },
      openIn: async () => new Map([...agents].map(([id, { key }]) => [key, id])),
      wroteAt: (id) => wrote.get(id) ?? 0,
      shows: (id) => screens.get(id),
      type: (id, data) => agents.get(id)!.type(data),
      tell: (now) => told.push(now),
      after: 20,
      settles: 300,
    });
    made.push(it);
    return it;
  };
  beforeEach(() => {
    agents = new Map([["one", agent("a")], ["two", agent("b")]]);
    told.length = 0;
    wrote.clear();
    screens.clear();
  });
  afterEach(async () => {
    for (const it of made.splice(0)) await it.stop();
    fs.rmSync(file, { force: true });
  });
  const asked = (id: string) => agents.get(id)!.said.filter(({ asks }) => asks).map(({ asks }) => asks!.text);

  it("goes on by itself then, when somebody wants that", async () => {
    const until = Date.now() + 300;
    agents.get("one")!.limits(until, true);
    const it = goesOn();
    expect(await it.limit("one")).toEqual({ kind: "five_hour", until, goesOn: false });
    expect(await it.limit("two")).toBeNull();
    expect(await it.want("one", true)).toBe(true);
    expect(it.waiting()).toEqual({ one: until });
    expect(await it.limit("one")).toMatchObject({ goesOn: true });
    // Its menu closes at once, and once more before the words, for somebody may have opened another.
    expect(agents.get("one")!.typed).toEqual(["\x1b"]);
    await vi.waitFor(() => expect(asked("one")).toEqual(["Build it", "continue"]), 5_000);
    expect(agents.get("one")!.typed).toEqual(["\x1b", "\x1b", "\x1b[200~continue\x1b[201~\r"]);
    await vi.waitFor(() => expect(it.waiting()).toEqual({}), 5_000);
    expect(told).toEqual([{ one: until }, {}]);
    expect(agents.get("two")!.typed).toEqual([]);
  });

  it("leaves one alone that says on its screen that it goes on by itself", async () => {
    const WAITS = "Usage limit reached · limit resets 3:45pm\n  Continuing automatically\n  at 3:45pm · esc to cancel\n\n❯ ";
    const until = Date.now() + 1_000;
    const one = agents.get("one")!;
    one.limits(until);
    screens.set("one", WAITS);
    const it = goesOn();
    expect(await it.limit("one")).toEqual({ kind: "five_hour", until, goesOn: true });
    expect(it.waiting()).toEqual({ one: until });
    // One press for all of them changes nothing here. Escape would end what it does itself.
    expect(await it.want("one", true)).toBe(true);
    expect(one.typed).toEqual([]);

    // Called off here, it stops there as well, and then somebody can want it again.
    screens.set("one", WAITS);
    one.type = (data) => (one.typed.push(data), data === "\x1b" ? void screens.set("one", "Automatic continue cancelled\n❯ ") : void one.said.push({ asks: { text: "continue", pictures: [] } }));
    expect(await it.want("one", false)).toBe(true);
    expect(await it.limit("one")).toMatchObject({ goesOn: false });
    expect(it.waiting()).toEqual({});
    await it.want("one", true);
    // Somebody has chosen in its menu meanwhile that it does so itself after all. It is about to.
    screens.set("one", "Continuing shortly · esc to cancel");
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(asked("one")).toEqual(["Build it"]);
    expect(it.waiting()).toEqual({ one: until });
  });

  it("does not say whether one goes on before that can stand on its screen", async () => {
    const until = Date.now() + 5_000;
    agents.get("one")!.said.push({ at: Date.now(), limit: { kind: "five_hour", until } });
    const it = goesOn();
    expect(await it.limit("one")).toBeUndefined();
    await vi.waitFor(async () => expect(await it.limit("one")).toEqual({ kind: "five_hour", until, goesOn: false }), 3_000);
  });

  it("does not when it is called off, or somebody writes there", async () => {
    const it = goesOn();
    for (const id of ["one", "two"]) agents.get(id)!.limits(Date.now() + 1_500);
    await it.want("one", true);
    await it.want("two", true);
    await it.want("one", false);
    expect(Object.keys(it.waiting())).toEqual(["two"]);
    wrote.set("two", Date.now() + 1);
    await vi.waitFor(() => expect(it.waiting()).toEqual({}), 5_000);
    expect([asked("one"), asked("two")]).toEqual([["Build it"], ["Build it"]]);
  });

  it("keeps still when the conversation has gone on already", async () => {
    const it = goesOn();
    agents.get("one")!.limits(Date.now() + 1_000);
    await it.want("one", true);
    agents.get("one")!.said.push({ asks: { text: "Try another model", pictures: [] } });
    await vi.waitFor(() => expect(it.waiting()).toEqual({}), 5_000);
    expect(asked("one")).toEqual(["Build it", "Try another model"]);
  });

  it("waits once more when the limit still holds, but not for days", async () => {
    const it = goesOn();
    const [one, two] = [agents.get("one")!, agents.get("two")!];
    one.limits(Date.now() + 100);
    two.limits(Date.now() + 100);
    await it.want("one", true);
    await it.want("two", true);
    await vi.waitFor(() => expect([asked("one").length, asked("two").length]).toEqual([2, 2]), 5_000);
    one.limits(Date.now() + 1_500);
    two.limits(Date.now() + 3 * 24 * 60 * 60_000);
    await vi.waitFor(() => expect(Object.keys(it.waiting())).toEqual(["one"]), 3_000);
    await vi.waitFor(() => expect(asked("one")).toEqual(["Build it", "continue", "continue"]), 5_000);
    expect(asked("two")).toHaveLength(2);
  }, 20_000);

  it("outlives a restart, also when the session has another id then", async () => {
    agents.get("one")!.limits(Date.now() + 1_500);
    const before = goesOn();
    await before.want("one", true);
    await before.stop();
    agents = new Map([["three", agents.get("one")!]]);
    const it = goesOn();
    it.start();
    await vi.waitFor(() => expect(asked("three")).toEqual(["Build it", "continue"]), 5_000);
  });

  it("gets no Escape where it has no menu, for that means something else there", async () => {
    agents.get("one")!.limits(Date.now() + 200, false, { isPlain: true });
    const it = goesOn();
    await it.want("one", true);
    await vi.waitFor(() => expect(asked("one")).toEqual(["Build it", "continue"]), 5_000);
    expect(agents.get("one")!.typed).toEqual(["\x1b[200~continue\x1b[201~\r"]);
  });

  it("wants nothing where there is no limit", async () => {
    const it = goesOn();
    expect(await it.want("one", true)).toBe(false);
    expect(await it.want("nobody", true)).toBe(false);
    expect(it.waiting()).toEqual({});
  });
});
