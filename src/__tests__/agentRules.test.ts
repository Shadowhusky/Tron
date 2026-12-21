import { describe, expect, it } from "vitest";
import { fitRules, rulesPrompt, rulesStep, type RuleFile } from "../services/ai/agent/rules";
import { readThread } from "../features/agent/threadModel";

const file = (name: string, text: string, own = false): RuleFile => ({ name, path: `/p/${name}`, text, cut: false, own });
const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`).join("\n");

describe("fitRules", () => {
  const files = [file("own", "Answer briefly.", true), file("AGENTS.md", lines(100)), file("web/AGENTS.md", lines(20))];

  it("keeps everything there is room for, in order", () => {
    expect(fitRules(files, 5000).map((f) => [f.name, f.cut])).toEqual([["own", false], ["AGENTS.md", false], ["web/AGENTS.md", false]]);
  });

  it("shortens the farthest first, at the end of a line", () => {
    const [own, root, near] = fitRules(files, 400);
    expect([own.cut, root.cut, near.cut]).toEqual([false, true, false]);
    expect(lines(100).startsWith(`${root.text}\n`)).toBe(true);
    expect(own.text.length + root.text.length + near.text.length).toBeLessThanOrEqual(400);
  });

  it("never lets a project push out the person's own file", () => {
    const fitted = fitRules([file("own", "Answer briefly.", true), file("AGENTS.md", lines(9000))], 1000);
    expect(fitted[0].text).toBe("Answer briefly.");
    expect(fitted[1].cut).toBe(true);
  });

  it("leaves out what has no room at all", () => {
    expect(fitRules([file("AGENTS.md", "far away"), file("web/AGENTS.md", lines(20))], 150).map((f) => f.name)).toEqual(["web/AGENTS.md"]);
  });
});

it("tells the model where the rest of a shortened file is", () => {
  expect(rulesPrompt([])).toBe("");
  expect(rulesPrompt(fitRules([file("AGENTS.md", lines(100))], 100))).toContain("read_file /p/AGENTS.md for the rest");
});

it("is one quiet row in the conversation that opens", () => {
  const thread = [
    { step: "separator", output: "rename total", payload: {} },
    { step: "following", output: rulesStep([file("AGENTS.md", "Use pnpm.\n---\nNever npm.")]) },
    { step: "executed", output: "Read file: /p/cart.ts\n---\nx", payload: { tool: "read_file" } },
    { step: "done", output: "Done, it is renamed." },
  ];
  const [section] = readThread(thread, { running: false, pending: null });
  expect(section.items[0]).toMatchObject({ kind: "step", state: "quiet", name: "Following AGENTS.md", hasOutput: true });
  expect(section.steps).toBe(1);
});
