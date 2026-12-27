import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { Past } from "../../shared/pastConversations.cjs";
import { installedAgents, referenceTo, referenceToAgent } from "../services/pastConversations";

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

  it("tell which folders are projects, and which agent was there last", async () => {
    expect(await past.projects()).toEqual([{ folder: shop, at: NOW + 60_000, agents: ["Codex", "Claude Code"] }]);
  });

  it("are left out by the long search when their name or a request has the words", async () => {
    expect(await said("five cents")).toEqual([]);
    expect(await said("the")).not.toContainEqual(expect.objectContaining({ id: idOf(1) }));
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
    expect([referenceToAgent("Claude Code"), referenceToAgent("Codex")].map(lineOf)).toEqual(["claude", "codex"]);
    for (const other of ["agent:", "agent:bash", "agent:claude --print", "agent:claude\n", undefined, "", idOf(1), `conversation:claude:${idOf(1)}; rm -rf ~`, "conversation:claude:x", `conversation:bash:${idOf(1)}`]) expect(lineOf(other)).toBeNull();
  });

  it("say which agent somebody used last in a project, wherever in it they are", async () => {
    let there = ["claude", "codex"];
    const projects = [{ folder: "/p/shop-api", at: 3, agents: ["Claude Code"] }, { folder: "/p/shop", at: 2, agents: ["Codex", "Claude Code"] }, { folder: "C:\\p\\shop", at: 1, agents: ["Codex"] }];
    vi.stubGlobal("window", { electron: { ipcRenderer: { invoke: async () => projects, checkCommand: async (name: string) => there.includes(name) } } });
    for (const folder of ["/p/shop", "/p/shop/src/cart", "C:\\p\\shop\\src"]) expect(await installedAgents(folder)).toEqual(["Codex", "Claude Code"]);
    for (const folder of ["/p/shop-api", "/p/shop-web", undefined]) expect(await installedAgents(folder)).toEqual(["Claude Code", "Codex"]);
    there = ["claude"];
    expect(await installedAgents("/p/shop")).toEqual(["Claude Code"]);
    vi.unstubAllGlobals();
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

/** Everything that the long search finds, however many times it has to be asked. */
async function said(words: string, search = past, who?: string) {
  const all: Past[] = [];
  for (;;) {
    const { found, isAll } = await search.findSaid(words, all.length, undefined, who);
    all.push(...found);
    if (isAll) return all;
  }
}

describe("what an agent has said long ago", () => {
  const LONG = 9 * 1024 * 1024;
  const at = (n: number) => path.join(claude, "projects", "-some-project", `${idOf(n)}.jsonl`);
  const says = (text: string, more: object = {}) => ({ isSidechain: false, type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] }, uuid: "a", timestamp: "2027-01-01T00:00:00.000Z", ...more });
  const printed = (content: string) => ({ isSidechain: false, type: "user", message: { role: "user", content: [{ tool_use_id: "t", type: "tool_result", content }] }, uuid: "r", timestamp: "2027-01-01T00:00:00.000Z" });

  beforeAll(() => {
    keep(40, { asks: ["Old prices"], more: [says("Cash is rounded to five rappen there."), says("Later: five RAPPEN, but cards are not."), printed("five rappen in a file"), says("Nothing about it."), says("five rappen by a helper", { isSidechain: true })] });
    keep(41, { asks: ["Letters"], more: [says("Das ÜBERPRÜFEN wir später."), says("价格按五分取整，刷卡不用。"), says("Он сказал ПРИВЕТ всем."), says('He wrote "C:\\prices" there.')] });
    // Pictures and outputs have many megabytes in one line, wherever they stand.
    keep(42, { asks: ["Big"], more: [says("The walrus is before them."), printed(`walrus ${"x".repeat(LONG)}`), printed("y".repeat(LONG)), says("Something small."), printed("z".repeat(LONG))] });
    keep(43, { asks: ["Bigger and newer"], more: [says("A walrus, too."), ...Array.from({ length: 6 }, () => printed("w".repeat(LONG)))] });
    const list = path.join(claude, "history.jsonl");
    fs.writeFileSync(list, [...listed, { display: "And the discount", timestamp: NOW + 90_000, project: shop, sessionId: idOf(1) }].map((line) => `${JSON.stringify(line)}\n`).join(""));
    const event = (payload: object) => ({ timestamp: "2027-01-03T10:00:01.000Z", type: "event_msg", payload });
    fs.appendFileSync(path.join(codex, "sessions", "2027", "01", "03", `rollout-2027-01-03T10-00-00-${idOf(20)}.jsonl`), [
      { type: "response_item", payload: { type: "message", content: [{ type: "output_text", text: "platypus" }] } },
      event({ type: "item_completed", item: { type: "AgentMessage", id: "1", content: [{ type: "Text", text: "A platypus is in the sum." }] } }),
      event({ type: "item_completed", item: { type: "CommandExecution", id: "2", command: ["cat"], aggregated_output: "an ornithorhynchus" } }),
    ].map((line) => `${JSON.stringify(line)}\n`).join(""));
  });

  it("is found by all the words, in letters of any size, where they were said last", async () => {
    const [one, ...others] = await said("Five rappen");
    expect(others).toEqual([]);
    expect(one).toMatchObject({ id: idOf(40), title: "Old prices", folder: shop, said: "Later: five RAPPEN, but cards are not." });
    const line = fs.readFileSync(at(40), "utf8").slice(one.place).split("\n")[0];
    expect(JSON.parse(line).message.content[0].text).toBe("Later: five RAPPEN, but cards are not.");
  });

  it("is found together with words of its name", async () => {
    expect(await said("prices rappen cards")).toMatchObject([{ id: idOf(40), said: expect.stringContaining("cards are not") }]);
    expect(await said("letters rappen")).toEqual([]);
  });

  it("is found in every language, and with signs that a file writes in another way", async () => {
    for (const words of ["überprüfen", "ÜBERPRÜFEN später", "五分取整", "привет", '"c:\\prices"']) expect(await said(words), words).toMatchObject([{ id: idOf(41) }]);
  });

  it("is shown without the signs of its form, as long as nobody looks for them", async () => {
    keep(45, { asks: ["Form"], more: [says("## Result\n\n- The **wombat** is in `src/zoo.ts`\n- See [the list](https://example.com/wombats)\n\n```ts\nconst one = 1;\n```")] });
    fs.writeFileSync(path.join(claude, "history.jsonl"), listed.map((line) => `${JSON.stringify(line)}\n`).join(""));
    expect((await said("wombat"))[0].said).toBe("Result The wombat is in src/zoo.ts See the list const one = 1;");
    expect((await said("example.com/wombats"))[0].said).toContain("[the list](https://example.com/wombats)");
  });

  it("is not what a program has printed, or a helper has said", async () => {
    expect(await said("rappen file")).toEqual([]);
    expect(await said("rappen helper")).toEqual([]);
    expect(await said("ornithorhynchus")).toEqual([]);
  });

  it("is found before and behind lines of many megabytes, and told with the newest first", async () => {
    expect(await said("walrus")).toMatchObject([{ id: idOf(43), said: "A walrus, too." }, { id: idOf(42), said: "The walrus is before them." }]);
  });

  it("is found with Codex as well", async () => {
    expect(await said("platypus")).toMatchObject([{ agent: "Codex", id: idOf(20), said: "A platypus is in the sum." }]);
  });

  it("is found again in what was added, and in a file that was written anew", async () => {
    const newest = async () => (await said("quokka"))[0]?.said;
    keep(44, { asks: ["Grows"], more: [says("The first quokka."), says("Nothing.")] });
    fs.writeFileSync(path.join(claude, "history.jsonl"), listed.map((line) => `${JSON.stringify(line)}\n`).join(""));
    expect(await newest()).toBe("The first quokka.");
    fs.appendFileSync(at(44), `${JSON.stringify(says("The second quokka."))}\n${JSON.stringify(says("And nothing.")).slice(0, 40)}`);
    expect(await newest()).toBe("The second quokka.");
    fs.appendFileSync(at(44), `${JSON.stringify(says("And nothing.")).slice(40)}\n${JSON.stringify(says("The third quokka."))}\n`);
    expect(await newest()).toBe("The third quokka.");
    const other = `${at(44)}.new`;
    fs.writeFileSync(other, `${fs.readFileSync(at(44), "utf8").replace("third quokka", "last  quokka").replace("Nothing.", "Something else.")}`);
    fs.renameSync(other, at(44));
    expect(await newest()).toBe("The last quokka.");
  });

  it("is told once more to whoever asks again, and a new question ends the one before", async () => {
    const search = new PastConversations();
    const before = search.findSaid("walrus");
    expect(await said("platypus", search)).toHaveLength(1);
    expect(await before).toEqual({ found: [], isAll: true });
    expect(await said("walrus", search)).toHaveLength(2);
    expect(await said("walrus", search)).toHaveLength(2);
    expect(await search.findSaid("")).toEqual({ found: [], isAll: true });
    expect(await said("walrus", search)).toHaveLength(2);
    // Two letters stand everywhere.
    expect(await said("it", search)).toEqual([]);
  });

  it("does not disturb what somebody else looks for", async () => {
    const [phone, app] = await Promise.all([said("walrus", past, "phone"), said("platypus", past, "app")]);
    expect(phone).toHaveLength(2);
    expect(app).toHaveLength(1);
  });
});

describe("a conversation that is only read", () => {
  const line = (n: number, type: string, content: unknown, more = {}) => ({ parentUuid: n ? `l${n - 1}` : null, isSidechain: false, type, message: { role: type, content }, uuid: `l${n}`, timestamp: "2027-01-01T00:00:00.000Z", ...more });
  const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  beforeAll(() => {
    // Ten requests, each with a picture and an answer.
    const lines = Array.from({ length: 10 }, (_, i) => [
      line(3 * i, "user", [{ type: "text", text: `Request ${i}` }, { type: "image", source: { type: "base64", media_type: "image/png", data: PNG } }], { entrypoint: "cli", cwd: shop }),
      line(3 * i + 1, "assistant", [{ type: "text", text: `Answer ${i} has a ${i === 4 ? "capybara" : "word"}.` }]),
      line(3 * i + 2, "assistant", [{ type: "text", text: "x".repeat(100_000) }]),
    ]).flat();
    write(path.join(claude, "projects", "-some-project", `${idOf(50)}.jsonl`), lines);
  });
  type Part = NonNullable<Awaited<ReturnType<typeof past.read>>>;
  const asked = ({ said }: Part) => said.flatMap(({ asks }) => (asks ? [asks.text] : []));
  const have = ({ key }: Part, from: number, to: number) => ({ id: key, have: { key, from, to } });

  it("begins with the request that has the words, and goes on in both directions without a gap", async () => {
    const [one] = await said("capybara");
    const around = (await past.read(one))!;
    expect(around).toMatchObject({ key: idOf(50), cwd: shop });
    expect(asked(around).at(-1)).toBe("Request 4");
    expect(around.said.at(-1)!.says).toBe("Answer 4 has a capybara.");
    expect(around.isEnd).toBeUndefined();

    let { from, to } = around;
    const all = asked(around);
    for (let isEnd = false; !isEnd; ) {
      const more = (await past.read(have(around, from, to)))!;
      expect(more.from).toBe(from);
      expect(asked(more).length).toBeLessThanOrEqual(3);
      all.push(...asked(more));
      to = more.to;
      isEnd = !!more.isEnd;
    }
    while (from) {
      const more = (await past.read({ ...have(around, from, to), earlier: true }))!;
      all.unshift(...asked(more));
      from = more.from;
    }
    expect(all).toEqual(Array.from({ length: 10 }, (_, i) => `Request ${i}`));
  });

  it("begins at its end when there are no words", async () => {
    const end = (await past.read({ id: idOf(50) }))!;
    expect(end.isEnd).toBe(true);
    expect(asked(end).at(-1)).toBe("Request 9");
  });

  it("has its pictures, and nothing for an address that nobody gave out", async () => {
    const { said: [{ place }] } = (await past.read({ id: idOf(50) }))!;
    expect(await past.picture(`said/${idOf(50)}/${place}/0`)).toEqual({ mediaType: "image/png", base64: PNG });
    expect(await past.picture(`said/${idOf(98)}/0/0`)).toBeNull();
    expect(await past.picture("said/../../etc/passwd")).toBeNull();
    expect(await past.read({ id: "../../etc/passwd" })).toBeNull();
  });
});
