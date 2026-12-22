import { describe, expect, it } from "vitest";
import { applyEdit, nearest } from "../../shared/fileEdit.cjs";

const edited = (text: string, search: string, replace: string) => applyEdit(text, search, replace)?.content;

describe("applyEdit", () => {
  it("replaces what matches, and says how often and where", () => {
    expect(applyEdit("a\nfoo\nb foo\n", "foo", "qux")).toEqual({ content: "a\nqux\nb qux\n", replacements: 2, lines: [2, 3] });
    expect(applyEdit("fn = () => 1;", "1;", "$& $1")?.content).toBe("fn = () => $& $1");
  });

  it("finds nothing for a text that is not there, or for none", () => {
    expect(applyEdit("hello world", "absent", "x")).toBeNull();
    expect(applyEdit("hello world", "", "x")).toBeNull();
  });

  it.each([
    ["curly quotes", "say(“hello”)", `say("hello")`, `say("hi")`, "say(“hi”)"],
    ["each pair of them", "“one” and “one”", `"one"`, `"two"`, "“two” and “two”"],
    ["single ones, but not in a word", "‘a’, he said", "'a'", "'don't'", "‘don’t’, he said"],
    ["spaces that do not break", "alpha\u00A0beta gamma", "alpha beta", "X Y", "X Y gamma"],
  ])("finds what a model writes with plain signs: %s", (_, text, search, replace, result) => {
    expect(edited(text, search, replace)).toBe(result);
  });

  it("leaves the signs alone that were quoted exactly", () => {
    expect(edited("say(“hello”)", "“hello”", `"hello"`)).toBe(`say("hello")`);
  });

  it.each([
    ["a\r\nb\r\nc\r\n", "a\nb", "AA\nBB", "AA\r\nBB\r\nc\r\n"],
    ["a\r\nb\r\nc\r\n", "\nb\n", "\nB\n", "a\r\nB\r\nc\r\n"],
    ["a\r\nb\r\nc\r\n", "b", "b\nand more", "a\r\nb\r\nand more\r\nc\r\n"],
    ["a\r\nb\nc", "b", "b\nand more", "a\r\nb\nand more\nc"],
  ])("keeps the line ends of the file: %j", (text, search, replace, result) => {
    expect(edited(text, search, replace)).toBe(result);
  });
});

describe("nearest", () => {
  const text = "import a;\n\nfunction total() {\n\treturn 1;\n}\n";

  it("shows the lines that were probably meant", () => {
    expect(nearest(text, "function total() {\n  return 2;\n}")).toEqual({ line: 3, text: "function total() {\n\treturn 1;\n}" });
  });

  it("says nothing when that is a guess", () => {
    expect(nearest("x = 10;\ny = 2;\nx = 10;\n", "x = 10;\nz = 3;")).toBeNull();
    expect(nearest(text, "}")).toBeNull();
    expect(nearest(text, "nothing like it")).toBeNull();
  });
});
