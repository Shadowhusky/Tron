import { describe, expect, it } from "vitest";
import { makeRoom, tokensIn } from "../services/ai/agent/room";
import type { Message } from "../services/ai/claude";

const step = (i: number, size: number): Message[] => [
  { role: "assistant", content: `{"tool":"read_file","path":"/${i}"}` },
  { role: "user", content: `start ${i} ${"x".repeat(size)} end ${i}` },
];
const run = (steps: number, size: number): Message[] => [
  { role: "system", content: "Rules" },
  { role: "user", content: "The request" },
  ...Array.from({ length: steps }, (_, i) => step(i, size)).flat(),
];
const total = (history: Message[]) => history.reduce((sum, m) => sum + tokensIn(m.content), 0);

describe("room in a long run", () => {
  it("is not touched while there is enough", () => {
    const history = run(30, 3500);
    const before = structuredClone(history);
    expect(makeRoom(history, 200_000)).toBe(false);
    expect(history).toEqual(before);
  });

  it("is made at once, so that the conversation only grows for a long time after", () => {
    const history = run(30, 3500);
    let changes = 0;
    for (let i = 30; i < 130; i++) {
      if (makeRoom(history, 50_000)) changes++;
      expect(total(history)).toBeLessThan(50_000 * 0.75);
      history.push(...step(i, 3500));
    }
    expect(changes).toBeLessThan(10);
  });

  it("comes from old results first, whose beginning and end stay", () => {
    const history = run(12, 7000);
    const newest = structuredClone(history.slice(-8));
    expect(makeRoom(history, 30_000)).toBe(true);
    expect(history).toHaveLength(26);
    expect(history[0].content).toBe("Rules");
    expect(history[1].content).toBe("The request");
    expect(history[3].content).toMatch(/^start 0 x+\n\[6,\d+ characters were taken out to make room\. .*\]\nx+ end 0$/);
    expect(history.slice(-8)).toEqual(newest);
  });

  it("comes from the first steps when that is not enough", () => {
    const history = run(200, 100);
    const newest = structuredClone(history.slice(-8));
    expect(makeRoom(history, 4_000)).toBe(true);
    expect(total(history)).toBeLessThan(4_000 * 0.45);
    expect(history[1].content).toBe("The request");
    expect(history[2].content).toMatch(/^\[\d+ messages about the first steps were taken out/);
    expect(history.slice(-8)).toEqual(newest);
  });

  it("is also made when a server says that it was too long, and nothing more is there to take in the end", () => {
    const history = run(12, 3500);
    const sizes = [total(history)];
    while (makeRoom(history, 1_000_000, true)) sizes.push(total(history));
    expect(sizes.length).toBeGreaterThan(2);
    expect(sizes.length).toBeLessThan(8);
    expect(history.length).toBeLessThanOrEqual(11);
  });

  it("comes from newer results when the window is small, but never from the last one", () => {
    const history = run(4, 7000);
    const last = structuredClone(history.slice(-2));
    expect(makeRoom(history, 8_000)).toBe(true);
    expect(total(history)).toBeLessThan(8_000 * 0.7);
    expect(history).toHaveLength(10);
    expect(history[7].content).toMatch(/^start 2 x+ end 2$/);
    expect(history.slice(-2)).toEqual(last);
  });

  it("counts Chinese letters and pictures for what they are", () => {
    expect(tokensIn("x".repeat(350))).toBe(100);
    expect(tokensIn("终端".repeat(50))).toBe(100);
    expect(tokensIn([{ type: "image", source: {} }, { type: "text", text: "x".repeat(350) }])).toBe(1600);
  });
});
