import { describe, expect, it } from "vitest";
import { endsAsQuestion, saysNothing, suspicious, type BeforeAnswer } from "../services/ai/agent/answers";

const looked: BeforeAnswer = { worked: false, running: false, stuck: false, troubled: false };

describe("suspicious", () => {
  it("doubts answers that announce, ask for leave or hand the work back", () => {
    for (const answer of [
      "I'll create the file next.",
      "The config is broken.",
      "Shall I install the missing package?",
      "Run `npm install` and it will work.",
      "npm start",
    ])
      expect(suspicious(answer, looked), answer).toMatch(/^REJECTED/);
  });

  it("does not doubt what an answer about code says anyway", () => {
    for (const answer of [
      "It exports the type `CartItem` and the function `total`.",
      "Total is the sum of all prices. Let me know if you want to look at the tests as well.",
      "Es exportiert total und addItem.",
    ])
      expect(suspicious(answer, looked), answer).toBeNull();
  });

  it("lets an answer name what is left once loops were broken up", () => {
    expect(suspicious("Two files are remaining.", looked)).toMatch(/^REJECTED/);
    expect(suspicious("Two files are remaining.", { ...looked, stuck: true })).toBeNull();
  });
});

describe("saysNothing and endsAsQuestion", () => {
  it("knows an empty answer from a short one", () => {
    expect(saysNothing("Done.")).toBe(true);
    expect(saysNothing("Done, it exports total.")).toBe(false);
  });

  it("knows question marks of other scripts", () => {
    for (const request of ["what does it do?", "这个文件导出什么？", "ماذا يفعل هذا؟"]) expect(endsAsQuestion(request)).toBe(true);
    expect(endsAsQuestion("rename total to sum")).toBe(false);
  });
});
