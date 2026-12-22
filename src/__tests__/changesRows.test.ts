import { describe, expect, it } from "vitest";
import type changes from "../../shared/changes.cjs";
import { composeRequest, headingOf, differing, gapKey, labelOf, rowsOf, type LineRow, type Note, type Row } from "../features/changes/rows";

const file = (path: string, hunks: changes.Hunk[] | null, more: Partial<changes.ChangedFile> = {}): changes.ChangedFile => ({
  path,
  kind: "M",
  modes: ["100644", "100644"],
  added: 0,
  removed: 0,
  hunks,
  ...more,
});
const shape = (more: Partial<Parameters<typeof rowsOf>[1]> = {}) => ({ closed: new Set<string>(), shown: new Map<string, string[]>(), notes: [] as Note[], ...more });
const lines = (rows: Row[]) => rows.filter((row): row is LineRow => row.kind === "line");
const kinds = (rows: Row[]) => rows.map((row) => row.kind);

const cart = file("src/cart.ts", [
  { was: 7, is: 7, lines: [" export function total() {", "-  let sum = 0", "-  return sum", "+  return 0", " }"] },
  { was: 20, is: 19, lines: [" a", "-b", "+B!", " c", "\\"] },
]);

describe("rows of the changes sheet", () => {
  it("numbers lines before and now, and counts what lies between changes", () => {
    const rows = rowsOf([cart], shape());
    expect(kinds(rows)).toEqual(["file", "gap", "line", "line", "line", "line", "line", "gap", "line", "line", "line", "line", "end", "space"]);
    const [first, gone, alsoGone, added] = lines(rows);
    expect(first).toMatchObject({ sign: " ", was: 7, is: 7 });
    expect(gone).toMatchObject({ sign: "-", was: 8 });
    expect(gone.is).toBeUndefined();
    expect(alsoGone).toMatchObject({ sign: "-", was: 9 });
    expect(added).toMatchObject({ sign: "+", is: 8 });
    expect(rows[1]).toMatchObject({ kind: "gap", start: 1, count: 6 });
    expect(rows[7]).toMatchObject({ kind: "gap", start: 10, count: 9 });
    expect(rows[0]).toMatchObject({ kind: "file", digits: 2 });
  });

  it("shows the lines of a gap once they are known, with both numbers", () => {
    const shown = new Map([[gapKey("src/cart.ts", 10), ["x", "y", "z", "and", "more", "lines", "than", "there", "are", "room"]]]);
    const rows = rowsOf([cart], shape({ shown }));
    const opened = lines(rows).filter((row) => row.is && row.is >= 10 && row.is < 19);
    expect(opened).toHaveLength(9);
    expect(opened[0]).toMatchObject({ sign: " ", is: 10, was: 11, text: "x" });
    expect(rows.filter((row) => row.kind === "gap")).toHaveLength(1);
  });

  it("marks the words that differ only where one line was changed for one", () => {
    const rows = lines(rowsOf([cart], shape()));
    expect(rows.find((row) => row.text === "return 0")?.words).toBeUndefined();
    expect(rows.find((row) => row.text === "  return 0")?.words).toBeUndefined();
    const [gone, added] = [rows.find((row) => row.text === "b"), rows.find((row) => row.text === "B!")];
    expect(gone?.words).toBeUndefined();
    expect(added?.words).toBeUndefined();
    expect(differing("  return sum - sum * cart.discount", "  return sum - sum * cart.rebate")).toEqual([26, 34]);
    expect(differing("  return sum - sum * cart.discount", "  return Math.round(sum - sum * cart.discount)")).toBeUndefined();
    expect(differing('import { priceOf } from "./price"', 'import { inCents, priceOf } from "./price"')).toBeUndefined();
    expect(differing("abc", "xyz")).toBeUndefined();
  });

  it("never splits a character in two", () => {
    const [start, end] = differing("名前は😀です", "名前は😁です") ?? [];
    expect([start, end]).toEqual([3, 5]);
  });

  it("keeps a note under its line when the file moves, and at the head when the line is gone", () => {
    const notes: Note[] = [
      { id: "1", path: "src/cart.ts", lines: [{ sign: "+", is: 30, text: "  return 0" }], text: "Why zero?" },
      { id: "2", path: "src/cart.ts", lines: [{ sign: "+", is: 8, text: "gone now" }], text: "Gone" },
      { id: "3", path: "elsewhere.ts", lines: [{ sign: " ", is: 1, was: 1, text: "a" }], text: "Away" },
    ];
    const rows = rowsOf([cart], shape({ notes }));
    expect(rows[0]).toMatchObject({ kind: "note", gone: true, note: { id: "3" } });
    expect(rows[2]).toMatchObject({ kind: "note", gone: true, note: { id: "2" } });
    const at = rows.findIndex((row) => row.kind === "line" && row.text === "  return 0");
    expect(rows[at + 1]).toMatchObject({ kind: "note", gone: false, note: { id: "1" } });
  });

  it("folds a file, and says why a file has no lines", () => {
    const rows = rowsOf([cart, file("logo.png", [], { binary: true }), file("big.sql", null)], shape({ closed: new Set(["src/cart.ts"]) }));
    expect(kinds(rows)).toEqual(["file", "file", "binary", "space", "file", "ask", "space"]);
  });

  it("numbers a whole new file from one, and a deleted one not at all", () => {
    const added = file("new.ts", [{ was: 0, is: 1, lines: ["+a", "+b"] }], { kind: "A" });
    const deleted = file("old.ts", [{ was: 1, is: 0, lines: ["-a", "-b"] }], { kind: "D" });
    const rows = rowsOf([added, deleted], shape());
    expect(rows.filter((row) => row.kind === "gap")).toEqual([]);
    expect(lines(rows).map((row) => row.is ?? null)).toEqual([1, 2, null, null]);
  });
});

describe("what a comment says", () => {
  it("names the lines by their numbers now, or by the ones they had", () => {
    expect(labelOf("src/cart.ts", [{ sign: "+", is: 9, text: "" }, { sign: "+", is: 10, text: "" }])).toBe("cart.ts 9–10");
    expect(labelOf("src/cart.ts", [{ sign: "-", was: 4, text: "" }])).toBe("cart.ts, removed 4");
  });

  it("is headed by the words of the person, however much goes along", () => {
    const fence = { id: "1", path: "a.md", lines: [{ sign: "+" as const, is: 9, text: "```" }, { sign: "+" as const, is: 10, text: "" }], text: "Why\n\na fence?" };
    const other = { id: "2", path: "x.ts", lines: [{ sign: "-" as const, was: 3, text: "gone" }], text: " Keep this. " };
    expect(headingOf(composeRequest([other], ""))).toBe("Keep this.");
    expect(headingOf(composeRequest([fence, other], "Also run the tests"))).toBe("Also run the tests\nWhy\n\na fence?\nKeep this.");
    expect(headingOf("Fix the total")).toBe("Fix the total");
    expect(headingOf("")).toBe("");
  });

  it("puts what was typed first and quotes every line", () => {
    const text = composeRequest(
      [
        { id: "1", path: "my src/cart.ts", lines: [{ sign: "+", is: 9, text: "  a" }, { sign: "+", is: 10, text: "  b" }], text: " Round once. " },
        { id: "2", path: "x.ts", lines: [{ sign: "-", was: 3, text: "gone" }], text: "Keep this." },
      ],
      "Also run the tests",
    );
    expect(text).toBe(
      [
        "Also run the tests",
        "Address these comments on the changes:",
        "my src/cart.ts, lines 9–10\n```diff\n+  a\n+  b\n```\nRound once.",
        "x.ts, removed line 3\n```diff\n-gone\n```\nKeep this.",
      ].join("\n\n"),
    );
  });
});
