import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const { agentSkill, renewAgentSkill, setAgentSkill }: typeof import("../../shared/agentSkill.cjs") = require("../../shared/agentSkill.cjs");

let home: string;
const at = (folder: string) => path.join(home, folder, "skills", "tron", "SKILL.md");
const put = (file: string, text: string) => (fs.mkdirSync(path.dirname(file), { recursive: true }), fs.writeFileSync(file, text));
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "tron-skill-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("CLAUDE_CONFIG_DIR", path.join(home, ".claude"));
  expect(os.homedir()).toBe(home);
});
afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
});

it("is there only while somebody wants it", async () => {
  expect(await agentSkill()).toEqual({ on: false, others: [] });
  await renewAgentSkill();
  expect(fs.readdirSync(home)).toEqual([]);

  expect(await setAgentSkill(true)).toEqual({ on: true, others: [] });
  expect(fs.readdirSync(home)).toEqual([".agents"]);
  expect(fs.readFileSync(at(".agents"), "utf8")).toMatch(/^---\nname: tron\ndescription: [^\n]+\n---\n/);

  // Claude Code came later, and Tron has another text by now.
  fs.mkdirSync(path.join(home, ".claude"));
  put(at(".agents"), fs.readFileSync(at(".agents"), "utf8").replace("Terminals beside yours", "Old"));
  await renewAgentSkill();
  for (const folder of [".agents", ".claude"]) expect(fs.readFileSync(at(folder), "utf8")).toContain("# Terminals beside yours");

  put(path.join(path.dirname(at(".claude")), "mine.md"), "x");
  expect(await setAgentSkill(false)).toEqual({ on: false, others: [] });
  expect(fs.existsSync(path.dirname(at(".agents")))).toBe(false);
  expect(fs.readdirSync(path.dirname(at(".claude")))).toEqual(["mine.md"]);
});

it("leaves another skill of that name alone", async () => {
  put(at(".claude"), "---\nname: tron\n---\nThe film.");
  expect(await setAgentSkill(true)).toEqual({ on: true, others: [path.join("~", ".claude", "skills")] });
  expect(await setAgentSkill(false)).toEqual({ on: false, others: [path.join("~", ".claude", "skills")] });
  expect(fs.readFileSync(at(".claude"), "utf8")).toContain("The film.");
});
