import { describe, it, expect } from "vitest";
import { extractContextSnippet, lastLineWith, searchable, selectTabByIndex } from "../utils/tabSwitcher";
import type { Tab } from "../types";

// Test helper: make a minimal Tab with just the fields the switcher cares about.
function mk(id: string, title: string): Tab {
  return {
    id,
    title,
    root: { type: "leaf", sessionId: `s-${id}` },
    activeSessionId: `s-${id}`,
  };
}

// =============================================================================
// selectTabByIndex
// =============================================================================
describe("selectTabByIndex", () => {
  const tabs = [mk("a", "alpha"), mk("b", "beta"), mk("c", "gamma")];

  it("returns tab at 1-indexed position for digits 1..9", () => {
    expect(selectTabByIndex(tabs, 1)?.id).toBe("a");
    expect(selectTabByIndex(tabs, 2)?.id).toBe("b");
    expect(selectTabByIndex(tabs, 3)?.id).toBe("c");
  });

  it("returns null when index > tabs.length", () => {
    expect(selectTabByIndex(tabs, 5)).toBeNull();
    expect(selectTabByIndex(tabs, 9)).toBeNull();
  });

  it("digit 0 jumps to the LAST tab (matches browser convention)", () => {
    expect(selectTabByIndex(tabs, 0)?.id).toBe("c");
    expect(selectTabByIndex([mk("x", "x"), mk("y", "y")], 0)?.id).toBe("y");
  });

  it("returns null on empty tab list", () => {
    expect(selectTabByIndex([], 1)).toBeNull();
    expect(selectTabByIndex([], 0)).toBeNull();
  });

  it("rejects out-of-range indices", () => {
    expect(selectTabByIndex(tabs, -1)).toBeNull();
    expect(selectTabByIndex(tabs, 10)).toBeNull();
  });
});

// =============================================================================
// lastLineWith — the newest line with some words
// =============================================================================

describe("lastLineWith", () => {
  const lines = searchable(["$ npm test", "12 passed", "$ npm run Build", "", "İstanbul is built"]);

  it("finds the newest one, whatever the case", () => {
    expect(lastLineWith(lines, "NPM")).toBe("$ npm run Build");
    expect(lastLineWith(lines, "passed")).toBe("12 passed");
    expect(lastLineWith(lines, "$ npm test")).toBe("$ npm test");
    expect(lastLineWith(lines, "built")).toBe("İstanbul is built");
  });

  it("finds nothing across two lines, or in nothing", () => {
    expect(lastLineWith(lines, "passed $")).toBeUndefined();
    expect(lastLineWith(searchable([]), "npm")).toBeUndefined();
  });
});

// =============================================================================
// extractContextSnippet — concise preview around a match
// =============================================================================

describe("extractContextSnippet", () => {
  it("returns null when query is not present", () => {
    expect(extractContextSnippet("hello world", "xyz")).toBeNull();
  });

  it("returns null for empty inputs", () => {
    expect(extractContextSnippet("", "q")).toBeNull();
    expect(extractContextSnippet("abc", "")).toBeNull();
  });

  it("is case-insensitive when locating the match", () => {
    const out = extractContextSnippet("Stripe API key rotation completed", "stripe");
    expect(out).not.toBeNull();
    expect(out!.match.toLowerCase()).toBe("stripe");
  });

  it("preserves the original casing of the match in the result", () => {
    const out = extractContextSnippet("Pull request #4321 merged", "PULL");
    expect(out!.match).toBe("Pull");
  });

  it("centres the match in a window of roughly the requested width", () => {
    const text =
      "some preface context that does not matter and then the keyword needle in the middle and lots more trailing text we do not need";
    const out = extractContextSnippet(text, "needle", { window: 60 });
    expect(out!.match).toBe("needle");
    const total = out!.prefix.length + out!.match.length + out!.suffix.length;
    expect(total).toBeLessThanOrEqual(60 + 4); // window + ellipses
    expect(out!.prefixTruncated).toBe(true);
    expect(out!.suffixTruncated).toBe(true);
  });

  it("does not add a leading ellipsis when the match is near the start", () => {
    const out = extractContextSnippet("needle at the very beginning of the line", "needle", { window: 60 });
    expect(out!.prefixTruncated).toBe(false);
    expect(out!.prefix.startsWith("…")).toBe(false);
  });

  it("does not add a trailing ellipsis when the match is near the end", () => {
    const out = extractContextSnippet("jump straight to the needle", "needle", { window: 60 });
    expect(out!.suffixTruncated).toBe(false);
  });

  it("collapses newlines and excess whitespace inside the snippet", () => {
    const text = "line one\n\n\nthe   needle   here\n\nline three";
    const out = extractContextSnippet(text, "needle");
    const joined = out!.prefix + out!.match + out!.suffix;
    expect(joined).not.toMatch(/\n/);
    expect(joined).not.toMatch(/ {2,}/);
  });
});
