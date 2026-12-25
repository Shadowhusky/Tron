import { describe, expect, it } from "vitest";
import { closeEnds, readAnswer } from "../features/agent/answerText";

describe("closeEnds", () => {
  it.each([
    ["See [the write-", "See the write-"],
    ["See [the write-up](https://exa", "See the write-up"],
    ["See [the write-up](https://example.com)", "See [the write-up](https://example.com)"],
    ["Use `npm te", "Use `npm te`"],
    ["Use `arr[0", "Use `arr[0`"],
    ["**The host is", "**The host is**"],
    ["**The host is*", "**The host is**"],
    ["Done **", "Done "],
    ["**Done** and\nnext [", "**Done** and\nnext "],
    ["```sh\nls [a", "```sh\nls [a"],
    ["**The host ", "**The host**"],
    ["It is *really ", "It is *really*"],
    ["5 * 3", "5 * 3"],
    ["Three things follow:\n-", "Three things follow:"],
    ["Three things follow:\n1.", "Three things follow:"],
    ["Like this:\n``", "Like this:"],
    ["Like this:\n```ts", "Like this:"],
    ["Prices:\n\n| Tea | 4", "Prices:\n"],
    ["Prices:\n\n| Tea | 4 |\n|--", "Prices:\n"],
    ["| Tea | 4 |\n|---|---|\n| Milk", "| Tea | 4 |\n|---|---|\n| Milk"],
  ])("%j shows as %j", (typed, shown) => expect(closeEnds(typed)).toBe(shown));
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const wordsOf = (token: any): string => {
  const parts = token.type === "table" ? [...token.header, ...token.rows.flat()] : (token.items ?? token.tokens);
  return parts ? parts.map(wordsOf).join(token.type === "table" || token.items ? "\n" : "") : (token.text ?? "");
};
/** What each block of an answer is and says, so far. */
const seen = (text: string) =>
  readAnswer(closeEnds(text)).blocks.map((block) => ({ type: block.type, depth: "depth" in block ? block.depth : 0, text: wordsOf(block) }));

it.each([
  ["[Sales (May).pdf](Sales (May).pdf)", ["file://Sales (May).pdf"]],
  ["[cart.ts](/Volumes/My Disk/shop/src/cart.ts:12) and [b](<my notes.md>)", ["file:///Volumes/My Disk/shop/src/cart.ts:12", "file://my notes.md"]],
  ['[a](b.md) and [c](https://example.com "A title")', ["file://b.md", "https://example.com"]],
  ["[note](see below), Array[i](a, b), [ ](x y.md", []],
])("a file with spaces in its name can be a link, and a remark in brackets is none: %s", (text, links) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const inside = (token: any): string[] => [...(token.type === "link" ? [token.href] : []), ...(token.tokens ?? []).flatMap(inside)];
  expect(readAnswer(text).blocks.flatMap(inside)).toEqual(links);
});

it("an answer that arrives letter by letter never shows a mark, and no block turns into another kind", () => {
  const ANSWER = [
    "The build fails because `src/session.ts` reads a session that **may not exist**, and it is *only* there.",
    "# What happened\nThe caller expects one every time:\n- it reads `expiresAt`\n- it never **checks it first** at all",
    "Like this:\n```ts\nconst session = store.find(id);\nif (!session) return null;\n```\nThat is all.",
    "| Tea | Price |\n|-----|------:|\n| Green | 4 |\n| Black | 3 |",
    "1. First [the docs](https://example.com/a_b)\n2. Then 5 * 3\n\n> A quote\n\nDone.",
  ].join("\n\n");
  const whole = seen(ANSWER);
  for (let to = 1; to <= ANSWER.length; to++) {
    const now = seen(ANSWER.slice(0, to));
    now.forEach((block, i) => {
      expect(`${i} ${block.type} ${block.depth}`, ANSWER.slice(0, to).slice(-60)).toBe(`${i} ${whole[i].type} ${whole[i].depth}`);
      if (block.type !== "code") expect(block.text, ANSWER.slice(0, to).slice(-60)).not.toMatch(/\*\*|\[|\]|`|\||(?<!\d )\*(?! \d)/);
    });
  }
});

describe("readAnswer", () => {
  it("keeps the blocks before the last one the same while text arrives", () => {
    const before = readAnswer("One\n\n- a\n- b\n\nTh").blocks.map((b) => b.raw.trim());
    const after = readAnswer("One\n\n- a\n- b\n\nThree\n\n").blocks.map((b) => b.raw.trim());
    expect(before.slice(0, 2)).toEqual(after.slice(0, 2));
  });
});
