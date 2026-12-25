import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const load = createRequire(import.meta.url);
const { forClaude, forCodex }: typeof import("../../shared/agentCommands.cjs") = load("../../shared/agentCommands.cjs");
const { ProjectFiles }: typeof import("../../shared/projectFiles.cjs") = load("../../shared/projectFiles.cjs");

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tron-words-")));
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(base, file)), { recursive: true });
  fs.writeFileSync(path.join(base, file), text);
};
const skill = (folder: string, fields: string, text = "# Do it\n") => write(`${folder}/SKILL.md`, `---\n${fields}\n---\n\n${text}`);

describe("what can be called in Claude Code", () => {
  const home = path.join(base, "claude");
  const shop = path.join(base, "shop");
  fs.mkdirSync(path.join(shop, ".git"), { recursive: true });
  skill("claude/skills/ship-it", "name: ship\ndescription: Commits, pushes and opens a pull request\nargument-hint: '[level] [target]'");
  skill("claude/skills/plain", "effort: high", "\n## Tidy the desk\n\nStart here.\n");
  skill("claude/skills/hidden", "description: Only for Claude\nuser-invocable: no");
  skill("claude/skills/off", "description: Switched off");
  skill("claude/skills/folded", 'description: >-\n  In two lines\n  of its own\nname: "folded"');
  skill("claude/skills/both", "description: Mine");
  write("claude/commands/deploy.md", "Bring it to the server\n");
  write("claude/commands/frontend/component.md", '---\ndescription: "A \\"new\\" component"\n---\nWrite it');
  write("claude/settings.json", JSON.stringify({ enabledPlugins: { "tools@market": true, "other@market": false }, skillOverrides: { off: "off" } }));
  write("claude/plugins/installed_plugins.json", JSON.stringify({ version: 2, plugins: { "tools@market": [{ scope: "user", installPath: path.join(base, "cache/tools") }], "other@market": [{ scope: "user", installPath: path.join(base, "cache/other") }] } }));
  write("cache/tools/.claude-plugin/plugin.json", JSON.stringify({ name: "kit", skills: "./more" }));
  skill("cache/tools/skills/review", "description: Of a plugin");
  skill("cache/tools/more/extra", "description: In another folder of it");
  write("cache/tools/commands/db/migrate.md", "Moves the data");
  skill("cache/other/skills/never", "description: Not enabled");
  skill("shop/.claude/skills/both", "description: Of the project");
  skill("shop/.claude/skills/total", "description: Adds up the cart");
  write("shop/packages/web/.claude/commands/page.md", "A new page");
  fs.mkdirSync(path.join(shop, "packages/web/src"), { recursive: true });
  const find = async (cwd?: string) => new Map((await forClaude({ cwd, home })).map((one) => [one.name, one]));

  it("is what somebody has, each with what it says about itself", async () => {
    const all = await find();
    expect(all.get("/ship")).toEqual({ name: "/ship", about: "Commits, pushes and opens a pull request", hint: "[level] [target]" });
    expect(all.get("/plain")?.about).toBe("Tidy the desk");
    expect(all.get("/folded")?.about).toBe("In two lines of its own");
    expect(all.get("/deploy")?.about).toBe("Bring it to the server");
    expect(all.get("/frontend:component")?.about).toBe('A "new" component');
    for (const name of ["/ship-it", "/hidden", "/off", "/total", "/page", "/component"]) expect([name, all.has(name)]).toEqual([name, false]);
  });

  it("has what a plugin brings, as long as it is switched on", async () => {
    const all = await find();
    expect([...all.keys()].filter((name) => name.startsWith("/kit:")).sort()).toEqual(["/kit:db:migrate", "/kit:extra", "/kit:review"]);
    expect([...all.keys()].some((name) => /never|other/.test(name))).toBe(false);
  });

  it("has what the project brings, from its first folder down to the one it works in", async () => {
    const all = await find(path.join(shop, "packages/web/src"));
    expect([all.has("/total"), all.has("/page"), all.get("/both")?.about]).toEqual([true, true, "Mine"]);
    expect((await find(shop)).has("/page")).toBe(false);
  });

  it("knows which answers stand in the terminal alone", async () => {
    const all = await find();
    expect(all.get("/model")?.onScreen).toBe(true);
    expect(all.get("/compact")).not.toHaveProperty("onScreen");
  });
});

describe("what can be called in Codex", () => {
  it("is called with its own sign", async () => {
    const home = path.join(base, "codex");
    skill("codex/skills/draw", "name: draw\ndescription: Draws a picture");
    skill("codex/skills/away", "name: away\ndescription: Switched off");
    skill("store/.agents/skills/total", "name: total\ndescription: Adds up the cart");
    write("codex/prompts/draftpr.md", "---\ndescription: Prep a branch\nargument-hint: [FILES=<paths>] [PR_TITLE=\"<title>\"]\n---\n");
    write("codex/prompts/deeper/no.md", "Not looked for");
    write("codex/config.toml", 'model = "x"\n\n[[skills.config]]\nname = "away"\nenabled = false\n\n[[skills.config]]\nname = "draw"\nenabled = true\n');
    fs.mkdirSync(path.join(base, "store/.git"), { recursive: true });
    const all = new Map((await forCodex({ cwd: path.join(base, "store"), home })).map((one) => [one.name, one]));
    expect([all.get("$draw")?.about, all.get("$total")?.about, all.has("$away")]).toEqual(["Draws a picture", "Adds up the cart", false]);
    expect(all.get("/prompts:draftpr")).toEqual({ name: "/prompts:draftpr", about: "Prep a branch", hint: '[FILES=<paths>] [PR_TITLE="<title>"]' });
    expect([...all.keys()].some((name) => name.endsWith("no"))).toBe(false);
    expect(all.get("/review")?.onScreen).toBe(true);
  });
});

describe("the files of a project", () => {
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@t", ...args], { cwd: path.join(base, "repo"), stdio: "ignore" });
  const files = ["README.md", "src/cart.ts", "src/cart.test.ts", "src/components/CartTotal.tsx", "src/pages/checkout.tsx", "docs/the cart.md"];
  for (const file of files) write(`repo/${file}`, "x");
  write("repo/.gitignore", "out\n");
  write("repo/out/cart.js", "x");
  git("init", "-q");
  git("add", ".");
  git("commit", "-qm", "All");
  const repo = path.join(base, "repo");

  it("are found by a part of their name, the best one first", async () => {
    const all = new ProjectFiles();
    expect((await all.find(repo, "cart")).slice(0, 3)).toEqual(["src/cart.ts", "src/cart.test.ts", "src/components/CartTotal.tsx"]);
    expect(await all.find(repo, "CTot")).toEqual(["src/components/CartTotal.tsx"]);
    expect((await all.find(repo, "pages/ch"))[0]).toBe("src/pages/checkout.tsx");
    expect((await all.find(repo, "comp"))[0]).toBe("src/components/");
    expect(await all.find(repo, "out/")).toEqual([]);
    expect(await all.find(repo, "zz")).toEqual([]);
    expect(await all.find(path.join(repo, "src"), "check")).toEqual(["pages/checkout.tsx"]);
  });

  it("begin with what has changed", async () => {
    fs.writeFileSync(path.join(repo, "src/pages/checkout.tsx"), "y");
    write("repo/src/new.ts", "x");
    expect((await new ProjectFiles().find(repo, "")).slice(0, 2)).toEqual(["src/pages/checkout.tsx", "src/new.ts"]);
  });

  it("are found where Git does not look, and by everybody who asks first at the same time", async () => {
    fs.mkdirSync(path.join(repo, "out/shop"), { recursive: true });
    write("repo/out/shop/total.ts", "x");
    expect(await new ProjectFiles().find(path.join(repo, "out/shop"), "tot")).toEqual(["total.ts"]);
    const file = load.resolve("../../shared/git.cjs");
    delete load.cache[file];
    const fresh: { git(args: string[], options: { cwd: string }): Promise<{ out: Buffer }> } = load(file);
    const all = await Promise.all(Array.from({ length: 5 }, () => fresh.git(["ls-files", "README.md"], { cwd: repo }).then(({ out }) => out.toString().trim(), String)));
    expect(all).toEqual(Array(5).fill("README.md"));
  });

  it("are found without Git too", async () => {
    write("loose/a/deep/note.md", "x");
    write("loose/node_modules/b/note.md", "x");
    expect(await new ProjectFiles().find(path.join(base, "loose"), "note")).toEqual(["a/deep/note.md"]);
    expect(await new ProjectFiles().find(undefined, "note")).toEqual([]);
  });
});
