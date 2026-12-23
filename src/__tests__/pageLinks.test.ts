import { describe, expect, it } from "vitest";
import { findPages } from "../features/terminal/links/pages";
import { makeRow, type Row } from "../features/terminal/links/rows";

/** A screen of `cols` columns, where the terminal wraps what is longer. */
function screen(text: string, cols: number): Row[] {
  return text.split("\n").flatMap((line) => {
    const parts = line.match(new RegExp(`[^]{1,${cols}}`, "gu")) ?? [""];
    return parts.map((part, i) => makeRow([...part].map((chars) => ({ chars, width: 1 })), i < parts.length - 1));
  });
}
const urls = (text: string, row = 0, cols = 200) => findPages(screen(text, cols), row, cols).map(({ url }) => url);

describe("an address on the screen", () => {
  it.each([
    ["  ➜  Local:   http://localhost:5173/", ["http://localhost:5173/"]],
    ["Visit https://example.com/a?b=1&c=2#frag.", ["https://example.com/a?b=1&c=2#frag"]],
    ["See https://x.com/a: it works", ["https://x.com/a"]],
    ["Is it https://x.com/a?", ["https://x.com/a"]],
    ["https://en.wikipedia.org/wiki/Foo_(bar)", ["https://en.wikipedia.org/wiki/Foo_(bar)"]],
    ["(see https://en.wikipedia.org/wiki/Foo_(bar))", ["https://en.wikipedia.org/wiki/Foo_(bar)"]],
    ["Read [the docs](https://x.dev/guide) first", ["https://x.dev/guide"]],
    ['open "https://example.com/q" or `https://example.com/r`', ["https://example.com/q", "https://example.com/r"]],
    ["**https://x.com/a**", ["https://x.com/a"]],
    ["│ https://github.com/org/repo/pull/12 │", ["https://github.com/org/repo/pull/12"]],
    ["listening on 0.0.0.0:8000", ["http://localhost:8000"]],
    ["Uvicorn running on http://0.0.0.0:8080/ (Press CTRL+C)", ["http://localhost:8080/"]],
    ["ready at localhost:3000/api, ipv6 [::1]:5000", ["http://localhost:3000/api", "http://[::1]:5000"]],
    ["see github.com/anthropics/claude-code for details", ["https://github.com/anthropics/claude-code"]],
    ["docs at www.example.com/guide.", ["https://www.example.com/guide"]],
    ["origin\tgit@github.com:org/my.repo.git (fetch)", ["https://github.com/org/my.repo"]],
    ["hosted on github.com, mail user@example.com/x, see /srv/example.com/index.html", []],
    ["version 1.2.3, ratio 3:4, db:5432, localhost:99999, Tron.app/Contents", []],
    ["https://", []],
  ])("%s", (text, expected) => {
    expect(urls(text)).toEqual(expected);
  });

  it("ends where a text without spaces goes on, but not inside of a path in that language", () => {
    expect(urls("访问https://example.com/获取")).toEqual(["https://example.com/"]);
    expect(urls("请打开https://example.com/docs查看，然后")).toEqual(["https://example.com/docs"]);
    expect(urls("见 https://zh.wikipedia.org/wiki/中文维基百科。")).toEqual(["https://zh.wikipedia.org/wiki/中文维基百科"]);
    expect(urls("https://example.com/search?q=价格&page=2")).toEqual(["https://example.com/search?q=价格&page=2"]);
  });

  it("that was cut off leads nowhere, unless it stands in full nearby", () => {
    expect(urls("see https://github.com/org/rep…")).toEqual([]);
    expect(urls("see https://github.com/org/rep…\n\nhttps://github.com/org/repo/pull/12")).toEqual(["https://github.com/org/repo/pull/12"]);
  });
});

describe("an address that takes several rows", () => {
  const whole = "https://github.com/anthropics/claude-code/issues/48037?tab=comments&page=2#issue-1";

  it("is one link wherever the terminal has wrapped it", () => {
    for (let cols = 12; cols < 100; cols++) {
      const text = `see ${whole} for more`;
      const rows = screen(text, cols);
      const [first, last] = [4, 4 + whole.length - 1].map((at) => Math.floor(at / cols));
      for (let row = first; row <= last; row++) expect(findPages(rows, row, cols).map(({ url }) => url), `${cols} columns, row ${row}`).toEqual([whole]);
    }
  });

  it("is one link where a program has cut it at its own width, with whatever it draws beside it", () => {
    const drawn: [string, (part: string, width: number) => string, number][] = [
      ["at the edge", (part) => part, 0],
      ["with a margin", (part) => `  ${part}`, 4],
      ["in a box", (part, width) => `│ ${part.padEnd(width)} │`, 4],
      ["beside another pane", (part, width) => `other text │ ${part.padEnd(width)} │ more of it here`, 0],
    ];
    for (const [where, draw, more] of drawn) {
      for (let width = 24; width < 70; width++) {
        const parts = whole.match(new RegExp(`.{1,${width}}`, "g"))!;
        const text = [...parts.map((part) => draw(part, width)), draw("and this is the next line", width)].join("\n");
        const cols = where === "beside another pane" ? 200 : width + more;
        for (let row = 0; row < parts.length; row++) expect(urls(text, row, cols), `${where}, ${width} wide, row ${row}`).toEqual([whole]);
        expect(urls(text, parts.length, cols), `${where}, ${width} wide, the next line`).toEqual([]);
      }
    }
  });

  it("can be broken after a slash, when the next part had no room", () => {
    const text = "see https://github.com/anthropics/\n  claude-code-with-a-long-name/issues/48037 for more";
    expect(urls(text, 0, 50)).toEqual(["https://github.com/anthropics/claude-code-with-a-long-name/issues/48037"]);
    expect(urls(text, 1, 50)).toEqual(["https://github.com/anthropics/claude-code-with-a-long-name/issues/48037"]);
  });

  it("does not take in the next sentence or the next address", () => {
    expect(urls("see https://example.com/page\nand then run the command", 0, 40)).toEqual(["https://example.com/page"]);
    expect(urls("see https://example.com/a-long-page-here\nand then run", 0, 40)).toEqual(["https://example.com/a-long-page-here"]);
    expect(urls("https://example.com/a\nhttps://example.com/b", 0, 24)).toEqual(["https://example.com/a"]);
    expect(urls("(see https://example.com/a-long-page-it)\nv2.0 is out", 0, 40)).toEqual(["https://example.com/a-long-page-it"]);
    expect(urls("│ see https://example.com/page │\n╰──────────────────────────────╯", 0, 34)).toEqual(["https://example.com/page"]);
  });
});
