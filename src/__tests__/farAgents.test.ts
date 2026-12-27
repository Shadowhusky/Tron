import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";

const { FarAgents }: typeof import("../../shared/farAgents.cjs") = createRequire(import.meta.url)("../../shared/farAgents.cjs");
const base = fs.mkdtempSync(path.join(os.tmpdir(), "tron-far-"));
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

const base64 = (text: string) => Buffer.from(text).toString("base64");
const report = (token: string, pid: number, pairs: string, at = Date.now()) => {
  const body = `pid=${pid}:time=${Math.floor(at / 1000)}:${pairs}`;
  return `\x1b]7577;${body}:mac=${createHash("sha256").update(`${body}:${token}`).digest("hex")}\x1b\\`;
};
const words = (...all: string[]) => `argv=${all.map(base64).join(",")}`;

it("keeps what agents on a server have said of themselves, for the next Tron too", async () => {
  const file = path.join(base, "far.json");
  const [one, other] = [randomUUID(), randomUUID()];
  const agents = new FarAgents(() => file);
  const token = agents.token("a");
  expect(token).not.toBe(agents.token("b"));
  // The clock over there is a day behind.
  agents.hear("a", `text${report(token, 7, words("codex", "resume", one), Date.now() - 86_400_000)}more${report(token, 8, words("pi", "--resume"))}`);
  agents.hear("a", report(token, 7, words("codex", "resume", other)));
  // Another terminal's, or none at all.
  agents.hear("a", report(agents.token("b"), 9, words("codex", "resume", one)) + report("guessed", 9, words("codex", "resume", one)));
  expect(agents.reports("a")).toEqual([{ pid: 8, words: ["pi", "--resume"] }, { pid: 7, words: ["codex", "resume", other] }]);
  agents.hear("a", report(token, 8, "clear=1"));
  await expect.poll(() => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : ""), { timeout: 5_000 }).toContain(other);
  await expect.poll(() => fs.readFileSync(file, "utf8"), { timeout: 5_000 }).not.toContain('"pi"');
  if (process.platform !== "win32") expect(fs.statSync(file).mode & 0o077).toBe(0);

  const next = new FarAgents(() => file);
  expect(next.token("a")).toBe(token);
  expect(next.reports("a")).toEqual([{ pid: 7, words: ["codex", "resume", other] }]);
  next.ended("a");
  expect(next.reports("a")).toEqual([]);
  await expect.poll(() => fs.readFileSync(file, "utf8"), { timeout: 5_000 }).not.toContain(other);
});
