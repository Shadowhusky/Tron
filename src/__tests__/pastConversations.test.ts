import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Past } from "../../shared/pastConversations.cjs";
import { referenceTo } from "../services/pastConversations";

const load = createRequire(import.meta.url);
const { PastConversations, lineOf }: typeof import("../../shared/pastConversations.cjs") = load("../../shared/pastConversations.cjs");
const { Comebacks }: typeof import("../../shared/comebacks.cjs") = load("../../shared/comebacks.cjs");

const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron past ")));
const [claude, codex, shop] = ["claude", "codex", "shop"].map((name) => path.join(base, name));
const idOf = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const NOW = 1_800_000_000_000;
const write = (file: string, lines: object[]) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
};

interface Kept {
  asks?: string[];
  cwd?: string;
  entrypoint?: string;
  more?: object[];
  isListed?: boolean;
  first?: string;
}
const listed: object[] = [];
/** A conversation of Claude Code, with its requests in the list of all requests. */
function keep(n: number, { asks = [], cwd = shop, entrypoint = "cli", more = [], isListed = true, first = asks[0] }: Kept) {
  const line = (type: string, content: unknown) => ({ parentUuid: null, isSidechain: false, type, message: { role: type, content }, uuid: `u${n}`, timestamp: "2027-01-01T00:00:00.000Z", cwd, sessionId: idOf(n), entrypoint });
  write(path.join(claude, "projects", "-some-project", `${idOf(n)}.jsonl`), [line("user", first), line("assistant", [{ type: "text", text: "Done." }]), ...more, { type: "last-prompt", lastPrompt: asks.at(-1) ?? "" }]);
  if (isListed) for (const [i, display] of asks.entries()) listed.push({ display, pastedContents: {}, timestamp: NOW + n * 1000 + i, project: cwd, sessionId: idOf(n) });
}

const before = { claude: process.env.CLAUDE_CONFIG_DIR, codex: process.env.CODEX_HOME };
beforeAll(() => {
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: claude, CODEX_HOME: codex });
  fs.mkdirSync(shop, { recursive: true });
  keep(1, { asks: ["[Image #1] Fix the total in the cart", "/model", "[Image #2]", "Now round every price to five cents"] });
  keep(2, { asks: ["Why is the login page slow?"], cwd: path.join(base, "gone") });
  keep(3, { asks: ["Something long ago"], more: [{ type: "ai-title", aiTitle: "Given by itself" }, { type: "custom-title", customTitle: "Release of March" }] });
  keep(4, { asks: ["Asked in an editor"], entrypoint: "claude-vscode", isListed: false });
  // Begun by a program, by the clock, or in the app of Claude.
  keep(5, { asks: ["Write a commit message"], entrypoint: "sdk-cli", isListed: false });
  keep(6, { first: '<scheduled-task name="sort-the-mail" file="x">Look</scheduled-task>', entrypoint: "claude-desktop", isListed: false });
  keep(7, { asks: ["Open somewhere"] });
  write(path.join(claude, "history.jsonl"), [...listed, { display: "Its file is gone", timestamp: NOW, project: shop, sessionId: idOf(99) }]);
  write(path.join(claude, "sessions", `${process.pid}.json`), [{ pid: process.pid, sessionId: idOf(7), cwd: shop, kind: "interactive" }]);
  const rollout = (n: number, source: unknown) =>
    write(path.join(codex, "sessions", "2027", "01", "03", `rollout-2027-01-03T10-00-00-${idOf(n)}.jsonl`), [{ type: "session_meta", payload: { id: idOf(n), cwd: shop, source, base_instructions: "x".repeat(200_000) } }]);
  rollout(20, "cli");
  rollout(21, "exec");
  rollout(22, { subagent: "review" });
  write(path.join(codex, "session_index.jsonl"), [{ id: idOf(20), thread_name: "Rounding in the cart", updated_at: "x" }, { id: idOf(22), thread_name: "A helper", updated_at: "x" }]);
  write(path.join(codex, "history.jsonl"), [{ session_id: idOf(20), ts: (NOW + 60_000) / 1000, text: "Round the sum and not the items" }]);
});
afterAll(() => {
  for (const [name, was] of [["CLAUDE_CONFIG_DIR", before.claude], ["CODEX_HOME", before.codex]] as const) {
    if (was === undefined) delete process.env[name];
    else process.env[name] = was;
  }
  fs.rmSync(base, { recursive: true, force: true });
});

const past = new PastConversations();
const titles = (found: Past[]) => found.map(({ title }) => title);

describe("past conversations", () => {
  it("are there with the newest first, as long as somebody has begun them and they can go on", async () => {
    const found = await past.find();
    expect(titles(found).filter((title) => title !== "Asked in an editor")).toEqual(["Rounding in the cart", "Open somewhere", "Release of March", "Why is the login page slow?", "Fix the total in the cart"]);
    expect(titles(found)).toContain("Asked in an editor");
    expect(found.find(({ agent }) => agent === "Codex")).toMatchObject({ id: idOf(20), folder: shop, at: NOW + 60_000 });
    // Claude Code finds it from anywhere, also when its folder is gone.
    expect(found.find(({ id }) => id === idOf(2))?.folder).toBe(os.homedir());
  });

  it("are found by all the words, wherever they are", async () => {
    expect(await past.find("FIVE cents")).toMatchObject([{ id: idOf(1), title: "Fix the total in the cart", said: "Now round every price to five cents" }]);
    expect(titles(await past.find("release march"))).toEqual(["Release of March"]);
    expect(titles(await past.find("round"))).toEqual(["Rounding in the cart", "Fix the total in the cart"]);
    expect(titles(await past.find("codex sum"))).toEqual(["Rounding in the cart"]);
    expect(titles(await past.find("shop long"))).toEqual(["Release of March"]);
    expect(await past.find("commit message")).toEqual([]);
    expect(await past.find("its file is gone")).toEqual([]);
  });

  it("tell where they are open already", async () => {
    const one = async (openIn?: Map<string, string>) => (await past.find("open somewhere", openIn))[0];
    expect(await one()).toMatchObject({ isElsewhere: true });
    expect(await one(new Map([[idOf(7), "pane-1"]]))).toMatchObject({ openIn: "pane-1" });
    expect(await one(new Map([[idOf(7), "pane-1"]]))).not.toHaveProperty("isElsewhere");
  });

  it("see what has been said since", async () => {
    fs.appendFileSync(path.join(claude, "history.jsonl"), `${JSON.stringify({ display: "And the discount", timestamp: NOW + 90_000, project: shop, sessionId: idOf(1) })}\n`);
    expect(titles(await past.find()).at(0)).toBe("Fix the total in the cart");
    expect(titles(await past.find("cart"))).toEqual(["Fix the total in the cart", "Rounding in the cart"]);
    expect(await past.find("discount")).toMatchObject([{ id: idOf(1) }]);
  });

  it("go on with a line that nobody but Tron can write", () => {
    const one = { agent: "Claude Code", id: idOf(1), title: "", folder: "", at: 0 } as Past;
    expect(lineOf(referenceTo(one))).toBe(`claude --resume ${idOf(1)}`);
    expect(lineOf(referenceTo({ ...one, isElsewhere: true }))).toBe(`claude --resume ${idOf(1)} --fork-session`);
    expect(lineOf(referenceTo({ ...one, agent: "Codex" }))).toBe(`codex resume ${idOf(1)}`);
    for (const other of [undefined, "", idOf(1), `conversation:claude:${idOf(1)}; rm -rf ~`, "conversation:claude:x", `conversation:bash:${idOf(1)}`]) expect(lineOf(other)).toBeNull();
  });

  it("bring their agent back in a new shell, also where agents do not come back by themselves", async () => {
    const comebacks = new Comebacks(() => path.join(base, "comebacks.json"), () => undefined);
    const of = `conversation:claude:${idOf(1)}`;
    expect(comebacks.begin("one", { kind: "zsh", of, cwd: shop, isWanted: false })).toMatchObject({ folder: shop });
    expect(comebacks.awaited("one")).toEqual({ name: undefined, line: undefined });
    // Any other shell begins with nothing.
    comebacks.begin("two", { kind: "zsh", of: "pane-9", cwd: shop });
    expect(comebacks.awaited("two")).toBeNull();
    await comebacks.finish();
  });
});
