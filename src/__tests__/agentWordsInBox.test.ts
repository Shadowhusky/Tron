import { describe, expect, it } from "vitest";
import { askedFor, commandsFor, filesFor, isAnsweredOnScreen } from "../features/box/agentWords";

const at = (text: string) => {
  const caret = text.indexOf("|");
  return askedFor(text.replace("|", ""), caret);
};

describe("what is asked for by its name", () => {
  it("is a command at the beginning, and a file or a skill of Codex anywhere", () => {
    expect(at("/sh|")).toEqual({ kind: "command", wanted: "/sh", from: 0, to: 3 });
    expect(at("/|")).toMatchObject({ kind: "command", wanted: "/" });
    expect(at("Draw it with $dr|")).toMatchObject({ kind: "command", wanted: "$dr", from: 13 });
    expect(at("Look at @src/ca| first")).toEqual({ kind: "file", wanted: "src/ca", from: 8, to: 15 });
    expect(at("@|")).toMatchObject({ kind: "file", wanted: "" });
    for (const text of ["Look in /etc|", "/ship quick|", "me@home|", "It costs 5 $ |", "Look at @src/cart.ts |", "|/ship"]) expect([text, at(text)]).toEqual([text, null]);
  });
});

describe("the commands that fit", () => {
  const all = [
    { name: "/ship", about: "Commits and pushes", hint: "[level]" },
    { name: "/shop-prices", about: "Checks every price" },
    { name: "/kit:review", about: "Of a plugin" },
    { name: "/code-review", about: "Look for bugs in what has changed" },
    { name: "/model", about: "Choose another model", onScreen: true as const },
    { name: "$draw", about: "Draws a picture" },
  ];
  const names = (text: string, used?: string[]) => commandsFor(text, askedFor(text, text.length)!, all, used).map(({ shown }) => shown);

  it("begin like that, have a word that does, or do that", () => {
    expect(names("/sh")).toEqual(["/ship", "/shop-prices"]);
    expect(names("/rev")).toEqual(["/kit:review", "/code-review"]);
    expect(names("/bug")).toEqual(["/code-review"]);
    expect(names("$")).toEqual(["$draw"]);
    expect(names("/zz")).toEqual([]);
  });

  it("stand in the order in which they were used last", () => {
    expect(names("/", ["/model", "/gone", "/shop-prices"]).slice(0, 3)).toEqual(["/model", "/shop-prices", "/ship"]);
  });

  it("go into the text with a space behind them, where somebody goes on", () => {
    expect(commandsFor("/sh", askedFor("/sh", 3)!, all)[0]).toMatchObject({ line: "/ship ", caret: 6, hint: "[level]", note: "Commits and pushes" });
    const text = "With $dr a cat";
    expect(commandsFor(text, askedFor(text, 8)!, all)[0]).toMatchObject({ line: "With $draw a cat", caret: 11 });
  });

  it("are answered in the terminal, unless somebody has made them or their words say it", () => {
    expect(["/model", "/config", "/ship", "$draw"].map((name) => isAnsweredOnScreen(name, all))).toEqual([true, true, false, false]);
  });
});

describe("the files that fit", () => {
  const text = "Look at @ca first";
  const files = (names: string[], sign?: "@" | "") => filesFor(text, askedFor(text, 11)!, names, sign);
  it("go in with their sign, or in quotes where a blank would end them", () => {
    expect(files(["src/cart.ts", "docs/the cart.md", "src/cards/"])).toMatchObject([
      { line: "Look at @src/cart.ts first", caret: 21, shown: "cart.ts", note: "src/" },
      { line: 'Look at "docs/the cart.md" first', shown: "the cart.md", note: "docs/" },
      { line: "Look at @src/cards/ first", shown: "cards/", note: "src/" },
    ]);
    expect(files(["src/cart.ts"], "")[0].line).toBe("Look at src/cart.ts first");
  });
});
