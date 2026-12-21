import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followRequest } from "../features/changes/requests";
import { sayAmount, sayLeft, sayNames, sayNote } from "../features/changes/madeText";

type Call = { call: string; files?: string[]; goesOn?: boolean };

describe("following a request", () => {
  let calls: Call[];
  let answers: Record<string, () => unknown>;
  const said = () => calls.map(({ call, files, goesOn }) => [call, ...(files ? [files.join()] : []), ...(goesOn ? ["goes on"] : [])].join(" "));

  beforeEach(() => {
    vi.useFakeTimers();
    calls = [];
    answers = { begin: () => true, end: () => null };
    const invoke = async (_channel: string, data: Call) => {
      calls.push(data);
      return { value: await answers[data.call]?.() };
    };
    vi.stubGlobal("window", { electron: { ipcRenderer: { invoke } }, dispatchEvent: () => true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const settle = () => vi.advanceTimersByTimeAsync(0);

  it("looks before the first step, after every step and at the end", async () => {
    const work = followRequest("s", new AbortController().signal);
    // Reading changes nothing, so nobody has to look.
    work.after("read.ts");
    await work.before();
    work.after("a.ts");
    work.after(undefined);
    work.end();
    work.end();
    await settle();
    expect(said()).toEqual(["begin", "start", "step a.ts", "end"]);
  });

  it("waits with the first step until the folder is known", async () => {
    let known: (ok: boolean) => void = () => {};
    answers.begin = () => new Promise<boolean>((resolve) => (known = resolve));
    const work = followRequest("s", new AbortController().signal);
    let free = false;
    void work.before().then(() => (free = true));
    await settle();
    expect(free).toBe(false);
    known(true);
    await settle();
    expect(free).toBe(true);
    expect(said()).toEqual(["begin", "start"]);
  });

  it("asks for nothing more where the folder is not covered", async () => {
    answers.begin = () => false;
    const work = followRequest("s", new AbortController().signal);
    await work.before();
    work.after("a.ts");
    work.end();
    await settle();
    expect(said()).toEqual(["begin"]);
  });

  it("gives a stopped agent a moment, and then ends without it", async () => {
    const stop = new AbortController();
    const work = followRequest("s", stop.signal);
    await work.before();
    stop.abort();
    await vi.advanceTimersByTimeAsync(3000);
    expect(said()).toEqual(["begin", "start"]);
    await vi.advanceTimersByTimeAsync(4000);
    expect(said()).toEqual(["begin", "start", "end"]);
  });

  it("notes what Claude Code and Codex say they changed", async () => {
    const work = followRequest("s", new AbortController().signal);
    await work.before();
    work.heard({ type: "tool_start", id: "1", name: "Write", input: { file_path: "/p/a.ts" } });
    work.heard({ type: "tool_start", id: "2", name: "file_change", input: { paths: ["b.ts", "c.ts"] } });
    work.heard({ type: "tool_end", id: "2", output: "", isError: false });
    work.heard({ type: "tool_end", id: "1", output: "", isError: false });
    await settle();
    expect(said()).toEqual(["begin", "start", "step b.ts,c.ts goes on", "step /p/a.ts goes on"]);
  });

  it("lets Claude Code start soon, and gives up the request when it acts before the folder is known", async () => {
    answers.begin = () => new Promise((resolve) => setTimeout(() => resolve(true), 1000));
    const work = followRequest("s", new AbortController().signal);
    let started = false;
    void work.ready().then(() => (started = true));
    await vi.advanceTimersByTimeAsync(300);
    expect(started).toBe(true);
    work.heard({ type: "tool_start", id: "1", name: "Write", input: { file_path: "a.ts" } });
    await vi.advanceTimersByTimeAsync(1000);
    work.end();
    await settle();
    expect(said()).toEqual(["begin", "start", "forget"]);
  });

  it("does nothing without tools", async () => {
    const work = followRequest(null, new AbortController().signal);
    await work.before();
    work.end();
    expect(work.id).toBeUndefined();
    expect(calls).toEqual([]);
  });
});

describe("the words under an answer", () => {
  it("names files without their folder, unless two are called the same", () => {
    expect(sayNames(["src/cart.ts"])).toBe("cart.ts");
    expect(sayNames(["src/cart.ts", "test/cart.ts", "docs/"])).toBe("src/cart.ts, test/cart.ts and docs");
    expect(sayNames(["a", "b", "c", "d", "e"])).toBe("a, b and 3 more");
  });

  it("gives every reason its own sentence", () => {
    expect(sayLeft([{ name: "src/cart.ts", why: "edited" }])).toBe("cart.ts was edited after this request, so it stays as it is.");
    expect(sayLeft([{ name: "a.ts", why: "shared" }, { name: "b.ts", why: "edited" }, { name: "c.ts", why: "edited" }])).toBe(
      "b.ts and c.ts were edited after this request, so they stay as they are. a.ts was changed by something else at the same time. Undo leaves it alone.",
    );
  });

  it("leaves out a side without lines", () => {
    expect([sayAmount({ added: 12, removed: 3 }), sayAmount({ added: 0, removed: 3 }), sayAmount({ added: 0, removed: 0 })]).toEqual(["+12 −3", "−3", ""]);
  });

  it("says what was left alone only when it matters", () => {
    const made = { id: "1", state: "done" as const, files: 2, added: 1, removed: 0, left: [{ name: "a.ts", why: "shared" as const }] };
    expect(sayNote(made)).toBe("");
    expect(sayNote(made, "undo")).toContain("a.ts");
    expect(sayNote({ ...made, files: 0 })).toContain("a.ts");
  });
});
