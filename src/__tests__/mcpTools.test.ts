import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import mcp from "../../shared/mcp.cjs";
import secrets from "../../shared/secrets.cjs";
import stores from "../../shared/stores.cjs";

const FIXTURES = path.join(__dirname, "fixtures/mcp");
const PROGRAM = path.join(FIXTURES, "program.mjs");
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const windows = process.platform === "win32";
const shown = (word: string) => (/[\s'"]/.test(word) ? (windows ? `"${word}"` : JSON.stringify(word)) : word);
const RUNS = `${shown(process.execPath)} ${shown(PROGRAM)}`;

const running: Array<{ tools: InstanceType<typeof mcp.Tools>; dir: string }> = [];
const started: ChildProcess[] = [];
afterEach(() => {
  for (const { tools, dir } of running.splice(0)) {
    tools.stopAll();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  started.splice(0).forEach((child) => child.kill());
});

function setUp(files: Record<string, unknown> = {}, more: { patience?: { answer?: number; forgotten?: number }; variables?: Record<string, string> } = {}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron-tools-")));
  const home = path.join(dir, "home");
  for (const [name, value] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(home, name)), { recursive: true });
    fs.writeFileSync(path.join(home, name), typeof value === "string" ? value : JSON.stringify(value));
  }
  const key = randomBytes(32);
  const vault = new secrets.Vault({ wrapped: "test", key }, () => key);
  const options = { keychain: async () => vault };
  const kept = new stores.KeptFile(path.join(home, ".tron/mcp.json"), options);
  const keys = new stores.KeptFile(path.join(home, ".tron/mcp-keys.json"), options);
  const known = new stores.KeptFile(path.join(home, ".tron/mcp-tools.json"), options);
  let changes = 0;
  const env = { PATH: process.env.PATH!, HOME: home, OPENAI_API_KEY: "sk-shell-0000000000000001", ...more.variables };
  const tools = new mcp.Tools({ home, version: "1.13.0", kept, keys, known, changed: () => changes++, variables: async () => env, patience: more.patience });
  running.push({ tools, dir });
  const ask = (channel: string, data: Record<string, unknown> = {}) => tools.handle(`mcp.${channel}`, data);
  const row = async (id: string, cwd?: string) => (await ask("list", { cwd })).servers.find((one: { id: string }) => one.id === id);
  const until = async (id: string, state: string, cwd?: string, ms = 15_000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if ((await row(id, cwd))?.state === state) return row(id, cwd);
    throw new Error(`${id} is ${(await row(id, cwd))?.state}, not ${state}`);
  };
  let calls = 0;
  const call = (id: string, tool: string, args: Record<string, unknown> = {}, cwd?: string) => ask("call", { callId: `c${++calls}`, id, tool, args, cwd });
  return { home, tools, keys, ask, row, until, call, changes: () => changes };
}

const cursor = (servers: Record<string, unknown>) => ({ ".cursor/mcp.json": { mcpServers: servers } });
const program = (mode = "good", more: Record<string, unknown> = {}) => ({ command: process.execPath, args: [PROGRAM, mode], ...more });

describe("servers that are programs", () => {
  it("starts only when switched on, offers its tools, and answers", async () => {
    const t = setUp(cursor({ test: program() }));
    expect(await t.row("cursor:test")).toMatchObject({ on: false, state: "off", runs: `${RUNS} good` });
    expect(await t.ask("tools", {})).toEqual([]);

    expect(await t.ask("switch", { id: "cursor:test", on: true })).toEqual({});
    const row = await t.row("cursor:test");
    expect(row).toMatchObject({ on: true, state: "ready" });
    expect(row.tools.map((tool: { name: string }) => tool.name)).toEqual(["echo", "env", "wait", "crash", "big"]);
    expect(row.tools[0].line).toBe("Says back what it gets.");

    expect(await t.ask("tools", {})).toEqual([{ id: "cursor:test", name: "test", tools: expect.arrayContaining([{ name: "echo", line: "Says back what it gets." }]) }]);
    expect(await t.call("cursor:test", "echo", { text: "hello" })).toEqual({ text: "hello", cut: false, failed: false });
    expect(await t.ask("describe", { id: "cursor:test", tool: "echo" })).toMatchObject({ text: "Says back what it gets. Nothing else.", schema: { required: ["text"] } });
    expect(await t.call("cursor:test", "bad name!")).toMatchObject({ failed: true });
  });

  it("keeps keys out of what comes back, and gives a program the shell's keys only where its own program would", async () => {
    const t = setUp({
      ...cursor({ mine: program("good", { env: { MY_TOKEN: "tok-0000000000000000000001" } }) }),
      ".tron/mcp.json": { mcpServers: { added: program() }, on: { "own:added": true } },
    });
    await t.ask("switch", { id: "cursor:mine", on: true });
    expect((await t.call("cursor:mine", "env", { name: "MY_TOKEN" })).text).toBe("•••");
    expect((await t.call("cursor:mine", "env", { name: "OPENAI_API_KEY" })).text).toBe("•••");
    await t.ask("retry", { id: "own:added" });
    expect((await t.call("own:added", "env", { name: "OPENAI_API_KEY" })).text).toBe("(not set)");
    expect((await t.call("own:added", "env", { name: "PATH" })).text).toBe(process.env.PATH);
  });

  it("asks before a project's server starts, with the exact command, and again when it changes", async () => {
    const t = setUp({ "shop/.git/HEAD": "", "shop/.mcp.json": { mcpServers: { pw: program("good", { env: { DEBUG: "1" } }) } } });
    const cwd = path.join(t.home, "shop");
    const id = `project:${cwd}:pw`;
    const asked = await t.ask("switch", { id, on: true, cwd });
    expect(asked.asks.exact).toBe(`DEBUG=1 ${RUNS} good`);
    expect((await t.row(id, cwd)).state).toBe("off");

    await t.ask("switch", { id, on: true, cwd, agreed: asked.asks.print });
    expect(await t.row(id, cwd)).toMatchObject({ on: true, state: "ready" });

    fs.writeFileSync(path.join(cwd, ".mcp.json"), JSON.stringify({ mcpServers: { pw: program("good", { env: { DEBUG: "1", NODE_OPTIONS: "--require ./x.js" } }) } }));
    const changed = await t.row(id, cwd);
    expect(changed).toMatchObject({ on: false, state: "off", asks: { again: true, exact: expect.stringContaining("NODE_OPTIONS=") } });
    expect(await t.call(id, "echo", { text: "x" }, cwd)).toMatchObject({ failed: true, text: "pw is switched off." });
    expect(await t.ask("tools", { cwd })).toEqual([]);
  });

  it("gives up on a server that never answers, and says so", async () => {
    const t = setUp({ ".codex/config.toml": `[mcp_servers.slow]\ncommand = ${JSON.stringify(process.execPath)}\nargs = [${JSON.stringify(PROGRAM)}, "hang"]\nstartup_timeout_sec = 1\n` });
    await t.ask("switch", { id: "codex:slow", on: true });
    expect(await t.row("codex:slow")).toMatchObject({ on: true, state: "failed", problem: "It did not answer within 1 seconds." });
  });

  it("shows what a program said before it ended, without the keys in it", async () => {
    const t = setUp(cursor({ early: program("early"), noise: program("noise"), nonsense: program("nonsense"), missing: { command: "tron-no-such-program" } }));
    for (const id of ["cursor:early", "cursor:nonsense", "cursor:missing"]) await t.ask("switch", { id, on: true });
    expect(await t.row("cursor:early")).toMatchObject({ state: "failed", problem: "It stopped while starting.", lines: "Error: Cannot find module './server.js'" });
    expect(await t.row("cursor:nonsense")).toMatchObject({ state: "failed", problem: "It is not a server with tools (MCP)." });
    expect(await t.row("cursor:missing")).toMatchObject({ state: "failed", problem: "tron-no-such-program is not on this computer." });
  });

  it("starts a server once more after it stopped, and not after the second time", async () => {
    const t = setUp(cursor({ test: program() }));
    await t.ask("switch", { id: "cursor:test", on: true });
    expect(await t.call("cursor:test", "crash")).toEqual({ failed: true, text: "test stopped while it worked on this. It may or may not have been done." });
    expect(await t.call("cursor:test", "echo", { text: "again" })).toMatchObject({ text: "again" });
    await t.call("cursor:test", "crash");
    expect(await t.call("cursor:test", "echo", { text: "once more" })).toMatchObject({ text: "once more" });
    await t.call("cursor:test", "crash");
    await t.call("cursor:test", "crash");
    expect(await t.row("cursor:test")).toMatchObject({ state: "failed", problem: "It stopped twice. Switch it off and on to start it again." });
    expect(await t.ask("tools", {})).toEqual([{ id: "cursor:test", name: "test", note: expect.stringContaining("does not work"), tools: [] }]);
  });

  it("ends a server that floods, and one that answers with too much", async () => {
    const t = setUp(cursor({ flood: program("flood"), big: program() }));
    await t.ask("switch", { id: "cursor:big", on: true });
    expect(await t.call("cursor:big", "big")).toMatchObject({ failed: true });
    expect(await t.row("cursor:big")).toMatchObject({ state: "failed", problem: "It sent more than Tron can take." });

    await t.ask("switch", { id: "cursor:flood", on: true });
    const before = performance.now();
    expect(await t.until("cursor:flood", "failed", undefined, 20_000)).toMatchObject({ problem: "It sent more than Tron can take." });
    expect(performance.now() - before).toBeGreaterThan(8000);
  }, 30_000);

  it("says that a long call still runs, answers when asked again, and stops one nobody asks about", async () => {
    const t = setUp(cursor({ test: program() }), { patience: { answer: 300, forgotten: 300 } });
    await t.ask("switch", { id: "cursor:test", on: true });
    expect(await t.ask("call", { callId: "long", id: "cursor:test", tool: "wait", args: { ms: 3000 } })).toEqual({ running: true });
    expect(await t.ask("result", { callId: "long" })).toEqual({ running: true });
    // A loaded computer may need a few more questions.
    let answer = await t.ask("result", { callId: "long" });
    for (let n = 0; n < 40 && answer.running; n++) answer = await t.ask("result", { callId: "long" });
    expect(answer).toMatchObject({ text: "done" });

    expect(await t.ask("call", { callId: "lost", id: "cursor:test", tool: "wait", args: { ms: 2000 } })).toEqual({ running: true });
    await wait(500);
    expect(await t.ask("result", { callId: "lost" })).toEqual({ failed: true, text: "Nobody waits for this any more." });
  });

  it("leaves no program behind when Tron ends, also what a server started itself", async () => {
    const mark = `family-${randomBytes(6).toString("hex")}`;
    const t = setUp(cursor({ test: { command: process.execPath, args: [PROGRAM, "family", mark] } }));
    await t.ask("switch", { id: "cursor:test", on: true });
    expect((await t.row("cursor:test")).state).toBe("ready");
    const [list, args] = windows
      ? ["powershell.exe", ["-NoProfile", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.CommandLine)\" }"]]
      : ["ps", ["-axo", "pid,command"]];
    const left = () => spawnSync(list as string, args as string[], { encoding: "utf8", maxBuffer: 1 << 26 }).stdout.split("\n").filter((line) => line.includes(mark));
    expect(left()).toHaveLength(2);
    t.tools.stopAll();
    for (let n = 0; n < 40 && left().length; n++) await wait(100);
    expect(left()).toEqual([]);
  });
});

async function address(port: number, ...flags: string[]) {
  const child = spawn(process.execPath, [path.join(FIXTURES, "address.mjs"), String(port), ...flags], { stdio: ["ignore", "pipe", "inherit"] });
  started.push(child);
  await new Promise((resolve) => child.stdout!.once("data", resolve));
  return `http://127.0.0.1:${port}/mcp`;
}

describe("servers at an address", () => {
  it("uses the key it was given, and says so when it is refused", async () => {
    const url = await address(4454, "--key");
    const t = setUp(cursor({ good: { url, headers: { "X-Api-Key": "k3y-for-tests-1" } }, wrong: { url, headers: { "X-Api-Key": "nope" } } }));
    await t.ask("switch", { id: "cursor:good", on: true });
    expect(await t.call("cursor:good", "echo", { text: "over http" })).toMatchObject({ text: "over http" });
    await t.ask("switch", { id: "cursor:wrong", on: true });
    expect(await t.row("cursor:wrong")).toMatchObject({ state: "failed", problem: "127.0.0.1:4454 refused the key it was given." });
  });

  it("signs in with the browser, keeps the sign-in secret, and comes back after the server forgot the session", async () => {
    const url = await address(4455, "--sign-in");
    const t = setUp(cursor({ remote: { url } }));
    const { address: open } = await t.ask("switch", { id: "cursor:remote", on: true });
    expect(open).toMatch(/^http:\/\/127\.0\.0\.1:4455\/authorize\?/);
    expect((await t.row("cursor:remote")).state).toBe("waiting");

    // The browser: the server sends it back to Tron with a code.
    const back = (await fetch(open, { redirect: "manual" })).headers.get("location")!;
    expect(await (await fetch(back)).text()).toContain("You are signed in");
    const row = await t.until("cursor:remote", "ready");
    expect(row).toMatchObject({ signedIn: true, tools: [{ name: "echo", line: "Says back what it gets." }] });

    const kept = (await t.keys.read()) as Record<string, { toolSecret: string }>;
    const token = JSON.parse(Object.values(kept)[0].toolSecret).tokens.access_token;
    expect(token).toBeTruthy();
    expect(JSON.stringify(await t.ask("list", {}))).not.toContain(token);
    const file = path.join(t.home, ".tron/mcp-keys.json");
    expect(fs.readFileSync(file, "utf8")).not.toContain(token);
    expect(fs.readFileSync(file, "utf8")).toContain("tron-sealed:1:");
    if (!windows) expect(fs.statSync(file).mode & 0o077).toBe(0);

    await fetch(`http://127.0.0.1:4455/forget`, { method: "POST" });
    expect(await t.call("cursor:remote", "echo", { text: "still here" })).toMatchObject({ text: "still here" });

    await t.ask("signOut", { id: "cursor:remote" });
    await t.until("cursor:remote", "signin");
  });
});
