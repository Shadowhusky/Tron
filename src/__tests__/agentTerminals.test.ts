import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentTerminals, type Ended, type Means } from "../features/agent/terminals";
import type { Wait } from "../features/terminal/waiting";
import { aiService } from "../services/ai";
import { clearBlocks, endBlock, startBlock } from "../services/blocks";
import type { AIConfig } from "../types";

interface Shell {
  waits: boolean | null;
  shows: string;
  asks?: Wait | null;
  last?: Ended;
  hasEnded?: boolean;
}

/** A page with terminals. Each one is at its prompt, or runs something. */
function page() {
  const all = new Map<string, Shell>([["main", { waits: true, shows: "" }]]);
  const calls: string[] = [];
  const runs = (id: string, command: string | null, shows = "") => {
    clearBlocks(id);
    if (command) startBlock(id, `${id}-1`, command);
    all.set(id, { waits: !command, shows });
  };
  const means = {
    open: vi.fn(async (name: string) => {
      const id = `new${all.size}`;
      calls.push(`open ${name}`);
      runs(id, null);
      return id;
    }),
    canOpen: vi.fn(async () => true),
    rename: (id: string, name: string) => void calls.push(`rename ${id} ${name}`),
    close: (id: string) => void (calls.push(`close ${id}`), all.delete(id)),
    isThere: (id: string) => all.has(id),
    hasEnded: (id: string) => !!all.get(id)?.hasEnded,
    isInFront: (id: string) => id === "main",
    waits: async (id: string) => all.get(id)!.waits,
    read: async (id: string) => all.get(id)!.shows,
    asks: (id: string) => all.get(id)!.asks ?? null,
    last: (id: string) => all.get(id)!.last ?? null,
  } satisfies Means;
  return { all, calls, runs, means, terminals: new AgentTerminals("main", means) };
}

describe("the terminals of the agent", () => {
  let here: ReturnType<typeof page>;
  beforeEach(() => (here = page()));

  it("stays where a shell waits, or says nothing", async () => {
    expect(await here.terminals.stepAside("npm test")).toBeNull();
    here.all.get("main")!.waits = null;
    expect(await here.terminals.stepAside("npm test")).toBeNull();
    expect([here.terminals.number, await here.terminals.ready()]).toEqual([1, "main"]);
    expect(here.calls).toEqual([]);
  });

  it("leaves alone what runs, and opens another one with the first command that is allowed", async () => {
    const { terminals, runs, calls } = here;
    runs("main", "npm run dev", "ready in 275 ms");
    expect(await terminals.stepAside("npm test")).toEqual({ from: 1, to: 2, running: "npm run dev", isNew: true, hasEnded: false });
    expect([terminals.id, terminals.number, await terminals.waits(), await terminals.read(20), calls]).toEqual([null, 2, true, "", []]);
    expect(await terminals.ready()).toBe("new1");
    expect(await terminals.ready()).toBe("new1");
    expect(calls).toEqual(["open Agent’s terminal"]);
    expect([terminals.nameOf(1), terminals.nameOf(), terminals.find(1), terminals.find(7)]).toEqual(["npm run dev", "Agent’s terminal", "main", null]);
  });

  it("goes on beside a shell that has ended, and opens one again that somebody has closed", async () => {
    const { terminals, all, calls } = here;
    all.get("main")!.hasEnded = true;
    expect(await terminals.stepAside("ls")).toMatchObject({ running: null, hasEnded: true, to: 2 });
    all.delete(await terminals.ready());
    expect(await terminals.ready()).toBe("new1");
    expect(calls).toEqual(["open Agent’s terminal", "open Agent’s terminal"]);
  });

  it("starts the same command again in its place", async () => {
    here.runs("main", "npm run dev");
    expect(await here.terminals.stepAside(" npm  run dev ")).toBeNull();
    here.runs("main", "true && (npm start || exit 1\n)");
    expect(await here.terminals.stepAside("npm start || exit 1")).toBeNull();
  });

  it("goes to a terminal that is free before it opens one", async () => {
    const { terminals, runs, calls } = here;
    runs("main", "npm run dev");
    await terminals.stepAside("npm run api");
    const second = await terminals.ready("PORT=81 npm run api");
    runs(second, "PORT=81 npm run api");
    expect(await terminals.stepAside("npm test")).toMatchObject({ from: 2, to: 3, isNew: true });
    const third = await terminals.ready();
    runs(third, "npm test");
    runs("main", null);
    expect(await terminals.stepAside("ls")).toEqual({ from: 3, to: 1, running: "npm test", isNew: false, hasEnded: false });
    expect(await terminals.ready()).toBe("main");
    expect(calls).toEqual(["open npm run api", "open Agent’s terminal"]);
    // The next request begins in the terminal of the session, and knows of what still runs.
    terminals.begin();
    expect(terminals.list()).toEqual(["Terminal 2: PORT=81 npm run api", "Terminal 3: npm test"]);
  });

  it("is called after what goes on in it", async () => {
    here.runs("main", "npm run dev");
    await here.terminals.stepAside("ls");
    await here.terminals.ready();
    await here.terminals.ready("npm run api");
    expect(here.calls).toEqual(["open Agent’s terminal", "rename new1 npm run api"]);
  });

  it("asks nobody for a password, and gives up after a terminal that did not open", async () => {
    const { terminals, runs, means } = here;
    runs("main", "npm run dev");
    means.canOpen.mockResolvedValueOnce(false);
    expect(await terminals.stepAside("ls")).toBeNull();
    means.open.mockRejectedValueOnce(new Error("no more"));
    await terminals.stepAside("ls");
    await expect(terminals.ready()).rejects.toThrow("no more");
    expect([terminals.id, await terminals.stepAside("ls")]).toEqual(["main", null]);
    terminals.begin();
    expect(await terminals.stepAside("ls")).toMatchObject({ to: 2 });
  });

  it("tells once what another one has printed since", async () => {
    const { terminals, runs, all } = here;
    runs("main", "npm run dev", "ready");
    await terminals.stepAside("npm test");
    await terminals.ready();
    expect(await terminals.news()).toBe("");
    all.get("main")!.shows = "ready\nerror in app.ts";
    expect(await terminals.news()).toBe("[New in terminal 1, where `npm run dev` goes on]\nready\nerror in app.ts");
    expect(await terminals.news()).toBe("");
    runs("main", null, "ready\nerror in app.ts\n$");
    expect(await terminals.news()).toContain("where nothing runs any more");
  });

  it("closes at the end what nobody needs", async () => {
    const { terminals, runs, calls } = here;
    runs("main", "npm run dev");
    await terminals.stepAside("npm run api");
    runs(await terminals.ready("npm run api"), "npm run api");
    await terminals.stepAside("npm test");
    await terminals.ready();
    await terminals.end();
    expect(calls.filter((call) => call.startsWith("close"))).toEqual(["close new2"]);
  });
});

/** The loop itself, with a model that says what the test wants. */
describe("a command while something runs in the terminal", () => {
  const SERVER = "VITE ready in 275 ms\n  Local: http://localhost:5173/";
  const config: AIConfig = { provider: "lmstudio", model: "fake", baseUrl: "http://localhost:1234", maxAgentSteps: 20 };
  const say = (action: object) => JSON.stringify(action);
  const DONE = say({ tool: "final_answer", content: "The tests pass: 24 of 24." });

  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  interface How {
    /** What runs before the agent comes. Null for nothing. */
    runs?: string | null;
    shows?: string;
    waits?: boolean | null;
    beside?: boolean;
    askToStop?: () => Promise<void>;
    /** Runs a command in place of one that ends at once. */
    run?: (command: string, here: ReturnType<typeof page>) => string;
    /** What becomes of a command that is typed into the terminal. */
    starts?: (here: ReturnType<typeof page>) => void;
  }
  async function ask(actions: string[], how: How = {}) {
    const work = play(actions, how);
    let isOver = false;
    void work.finally(() => (isOver = true)).catch(() => {});
    while (!isOver) await vi.advanceTimersByTimeAsync(500);
    return work;
  }
  async function play(actions: string[], how: How) {
    const here = page();
    here.runs("main", how.runs === undefined ? "npm run dev" : how.runs, how.shows ?? (how.runs === null ? "$" : SERVER));
    if (how.waits !== undefined) here.all.get("main")!.waits = how.waits;
    if (how.beside === false) here.means.canOpen.mockResolvedValue(false);
    const { terminals } = here;
    const heard: string[] = [];
    const typed: string[] = [];
    const ran: string[] = [];
    const steps: string[] = [];
    const svc = aiService as unknown as { streamOpenAIChat: unknown; asksForWork: unknown };
    svc.asksForWork = async () => true;
    let turn = 0;
    svc.streamOpenAIChat = async (_p: string, _m: string, _k: string, messages: { content: string }[]) => {
      heard.splice(0, Infinity, ...messages.map(({ content }) => content));
      return { content: actions[Math.min(turn++, actions.length - 1)], thinking: "" };
    };
    const result = await aiService.runAgent(
      "Run the tests",
      async (command) => (ran.push(`${await terminals.ready()}: ${command}`), how.run?.(command, here) ?? "24 passed"),
      async (text, by, terminal) => {
        typed.push(`${terminal ?? terminals.number}${by ? ` ${by}` : ""}: ${text}`);
        if (text === "\x03") here.runs("main", null, "$");
        if (by === "command" && how.starts) {
          here.runs(terminals.id!, text);
          how.starts(here);
        }
      },
      terminals.read,
      (step, output) => void steps.push(`${step}: ${step === "ended" ? output : output.split("\n")[0]}`),
      config, undefined, false, undefined, undefined,
      { rawUserTask: "Run the tests", terminals, atPrompt: terminals.waits, askToStop: how.askToStop },
    );
    return { here, result, heard, typed, ran, steps };
  }

  it("runs beside a server, which goes on", async () => {
    const { result, heard, typed, ran, steps } = await ask([say({ tool: "execute_command", command: "npm test" }), DONE]);
    expect(result).toMatchObject({ success: true });
    expect([ran, typed]).toEqual([["new1: npm test"], []]);
    expect(steps).toContain("beside: Beside npm run dev");
    expect(heard.join("\n")).toContain("(`npm run dev` goes on in terminal 1 and is not stopped. Your commands now run in terminal 2, a fresh shell in the same folder");
  });

  it("does so for anything that somebody has started, and never types into it", async () => {
    for (const shows of ["Password:", "Downloading 45%", "Compiling 12 of 80", ""]) {
      const { ran, typed } = await ask([say({ tool: "execute_command", command: "npm test" }), DONE], { shows });
      expect([shows, ran, typed]).toEqual([shows, ["new1: npm test"], []]);
    }
  });

  it("reads and types in the other one by its number", async () => {
    const { typed, heard } = await ask([
      say({ tool: "execute_command", command: "npm test" }),
      say({ tool: "read_terminal", terminal: 1, lines: 5 }),
      say({ tool: "send_text", terminal: 1, text: "r", description: "Reload" }),
      say({ tool: "read_terminal", terminal: 9 }),
      DONE,
    ]);
    expect(typed).toEqual(["1: r"]);
    const said = heard.join("\n");
    expect(said).toContain(`[Terminal 1 shows]\n${SERVER}`);
    expect(said).toContain("There is no terminal 9. Terminal 1: npm run dev");
  });

  it("asks once before it stops something, where there is no other way", async () => {
    const askToStop = vi.fn(async () => {});
    const { ran, typed, heard } = await ask([say({ tool: "execute_command", command: "npm test" }), DONE], { beside: false, askToStop });
    expect([ran, typed]).toEqual([["main: npm test"], ["1 allowed: \x03"]]);
    expect(askToStop).toHaveBeenCalledTimes(1);
    expect(heard.join("\n")).toContain("What ran in the terminal was stopped for this command.");
  });

  it("stops the server for the same command, to start it again", async () => {
    const askToStop = vi.fn(async () => {});
    const { typed } = await ask([say({ tool: "run_in_terminal", command: "npm run dev" }), DONE], { askToStop });
    expect(typed).toEqual(["1 allowed: \x03", "1 command: npm run dev"]);
  });

  it("follows a long command to its end, however silent it is, and says how that was", async () => {
    const began = Date.now();
    const { heard, steps, ran } = await ask([say({ tool: "execute_command", command: "npm run build" }), say({ tool: "read_terminal" }), DONE], {
      runs: null,
      run: (command, here) => {
        here.runs("main", command, `harbor ❯ ${command}\n> tsc`);
        setTimeout(() => {
          here.runs("main", null, "error TS2304\nharbor ❯");
          here.all.get("main")!.last = { id: "main-1", code: 2, output: "> tsc\nerror TS2304" };
        }, 90_000);
        return "__TIMEOUT__(Command is still running)\n> tsc";
      },
    });
    expect(ran).toEqual(["main: npm run build"]);
    // It looks every ten seconds by then, and does not wait for that when the command is over.
    expect(Date.now() - began).toBeLessThan(91_000);
    expect(steps).toContain("ended: npm run build\n---\nExit Code 2: > tsc\nerror TS2304");
    expect(heard.at(-1)).toContain("The command has FAILED with exit code 2. The terminal is idle.");
    expect(heard.join("\n")).not.toMatch(/waiting for input|unchanged for/);
  });

  it("waits while somebody types a password, and the model hears nothing of it", async () => {
    const { heard, steps, typed } = await ask([say({ tool: "run_in_terminal", command: "sudo make install" }), say({ tool: "read_terminal" }), DONE], {
      runs: null,
      starts: (here) => {
        here.all.get("main")!.shows = "harbor ❯ sudo make install\nPassword:";
        here.all.get("main")!.asks = "secret";
        setTimeout(() => here.runs("main", null, "Password:\ninstalled\nharbor ❯"), 60_000);
      },
    });
    expect(typed).toEqual(["1 command: sudo make install"]);
    expect(steps.filter((step) => step.startsWith("asks"))).toEqual(["asks: sudo asks for a password", "asks: "]);
    expect(heard.at(-1)).toContain("installed");
    expect(heard.join("\n")).not.toContain("terminal is waiting for input");
  });

  it("goes on after a server has started", async () => {
    const { heard, ran, typed } = await ask([
      say({ tool: "run_in_terminal", command: "npm run api" }), say({ tool: "read_terminal" }), say({ tool: "read_terminal" }),
      say({ tool: "execute_command", command: "npm test" }), DONE,
    ]);
    expect([typed, ran]).toEqual([["2 command: npm run api"], ["new1: npm test"]]);
    expect(heard.join("\n")).not.toContain("the task is COMPLETE");
  });

  it("takes a no for an answer", async () => {
    const askToStop = vi.fn(async () => { throw new Error("User denied command execution."); });
    const { ran, typed, heard } = await ask([say({ tool: "execute_command", command: "npm test" }), DONE], { beside: false, askToStop });
    expect([ran, typed]).toEqual([[], []]);
    expect(heard.join("\n")).toContain("User DENIED this command.");
  });
});

it("a command that has ended leaves its terminal free", () => {
  startBlock("x", "1", "npm test");
  endBlock("x", "1", 0, "/");
  expect(new AgentTerminals("x", page().means).running).toBeNull();
});
