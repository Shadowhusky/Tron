import { describe, expect, it } from "vitest";
import { splitThoughts, withoutThoughts } from "../services/ai/thoughts";

/** Feeds a text in pieces of every size, as a server might cut it. */
function everyWay(whole: string) {
  return Array.from({ length: whole.length }, (_, i) => i + 1).map((size) => {
    const feed = splitThoughts();
    const got = { text: "", thinking: "" };
    for (let at = 0; at < whole.length; at += size) {
      const { text, thinking } = feed(whole.slice(at, at + size));
      got.text += text;
      got.thinking += thinking;
    }
    return got;
  });
}

describe("what a model thinks and what it answers", () => {
  it.each([
    ["<think>First I look.</think>\n\nIt is done.", { thinking: "First I look.", text: "It is done." }],
    ["\n<thinking>a < b, so </b> stays</thinking>{\"tool\":\"final_answer\"}", { thinking: "a < b, so </b> stays", text: "{\"tool\":\"final_answer\"}" }],
    ["<thought>Hm.</thought>Yes", { thinking: "Hm.", text: "Yes" }],
    ["No tags at all, and <b>bold</b> stays.", { thinking: "", text: "No tags at all, and <b>bold</b> stays." }],
    ["<table>is not a thought</table>", { thinking: "", text: "<table>is not a thought</table>" }],
  ])("are told apart wherever %j is cut", (whole, expected) => {
    // Blanks between the two can arrive with either.
    for (const got of everyWay(whole)) expect({ thinking: got.thinking, text: got.text.trimStart() }).toEqual(expected);
  });

  it("are told apart in a whole answer too, also when the server swallowed the first tag", () => {
    expect(withoutThoughts("<think>Hm.</think>Yes")).toEqual({ thinking: "Hm.", text: "Yes" });
    expect(withoutThoughts("I look first.\n</think>\n\nIt is done.")).toEqual({ thinking: "I look first.", text: "It is done." });
    expect(withoutThoughts("<think>never closed")).toEqual({ thinking: "never closed", text: "" });
    expect(withoutThoughts("Plain.")).toEqual({ thinking: "", text: "Plain." });
  });
});
