import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findFiles, type Around, type Disk, type FileLink } from "../features/terminal/links/files";
import { makeRow, type Row } from "../features/terminal/links/rows";

const leads = createRequire(import.meta.url)("../../shared/leads.cjs");
const WINDOWS = process.platform === "win32";
const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "tron links ")));
const top = path.join(base, "Sam's Disk 4T", "shop");
const FILES = [
  "src/App.tsx",
  "src/cart.ts",
  "src/compose.ts",
  "src/components/layout/Panes.tsx",
  "src/components/layout/TerminalPane.tsx",
  "src/components/ui/Menu.tsx",
  "src/pages/index.ts",
  "src/server/index.ts",
  "app/(auth)/[id]/page.tsx",
  "routes/$id.tsx",
  "packages/@shop/ui/index.css",
  "My Project/notes for today.md",
  "it's here/a b.ts",
  "文档/日报.md",
  "docs/café.md",
  "docs/party 🎉.md",
  "tests/test_cart.py",
  "crates/core/main.rs",
  "package.json",
  "Makefile",
  ".env",
  "a.md",
  "node_modules/left/index.js",
];

beforeAll(() => {
  for (const file of FILES) {
    fs.mkdirSync(path.dirname(path.join(top, file)), { recursive: true });
    fs.writeFileSync(path.join(top, file), "x\n");
  }
});
afterAll(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 }));

const disk: Disk = {
  follow: (folders, asks) => leads.follow({ folders, asks }),
  named: (folder, names) => leads.named({ folder, names }),
};

const WIDE = /\p{Script=Han}|[🎉]/u;
/** A screen of `cols` columns. The terminal wraps a line that is longer, and a program that wraps for itself gives several. */
function screen(text: string, cols = 200): Row[] {
  return text.split("\n").flatMap((line) => {
    const rows: { chars: string; width: number }[][] = [[]];
    for (const chars of line) {
      const width = WIDE.test(chars) ? 2 : 1;
      if (rows.at(-1)!.length + width > cols) rows.push([]);
      rows.at(-1)!.push({ chars, width }, ...(width === 2 ? [{ chars: "", width: 0 }] : []));
    }
    return rows.map((cells, i) => makeRow(cells, i < rows.length - 1));
  });
}

/** Every letter that is marked, once. */
const textOf = (rows: Row[], { spots }: FileLink) => spots.filter((spot, i) => i === 0 || spot !== spots[i - 1]).map(({ row, at }) => rows[row].text[at]).join("");
const short = (file: string) => path.relative(top, file).split(path.sep).join("/");

/** What a row links: the text on the screen, the file, and where in it. */
async function links(text: string, { row = 0, cols, ...around }: Partial<Around> & { row?: number; cols?: number } = {}) {
  const rows = screen(text, cols);
  const found = await findFiles(rows, row, { folders: [top], windows: WINDOWS, ...around }, disk);
  return found.map((link) => {
    const file = short(link.path) + (link.isDirectory ? "/" : "");
    return { text: textOf(rows, link), to: link.line ? `${file}:${link.line}${link.col ? `:${link.col}` : ""}` : file, ...(link.others && { others: link.others.map(short) }) };
  });
}
const to = async (...args: Parameters<typeof links>) => (await links(...args)).map((link) => link.to);

describe("a file on the screen", () => {
  it.each([
    ["⏺ Update(src/cart.ts)", "src/cart.ts", "src/cart.ts"],
    ["Read [the cart](src/cart.ts) first", "src/cart.ts", "src/cart.ts"],
    ["Edited `src/cart.ts`.", "src/cart.ts", "src/cart.ts"],
    ["in \"src/cart.ts\", and more", "src/cart.ts", "src/cart.ts"],
    ["path=src/cart.ts;", "src/cart.ts", "src/cart.ts"],
    ["@src/cart.ts please", "src/cart.ts", "src/cart.ts"],
    ["⠋ Reading ./src/cart.ts…", "./src/cart.ts", "src/cart.ts"],
    ["modified:   src/components/layout/Panes.tsx", "src/components/layout/Panes.tsx", "src/components/layout/Panes.tsx"],
    ["src/cart.ts:12:5 - error TS2322: Type 'x'", "src/cart.ts:12:5", "src/cart.ts:12:5"],
    ["src/cart.ts(12,5): error TS2322", "src/cart.ts(12,5)", "src/cart.ts:12:5"],
    ["    at total (src/cart.ts:12:5)", "src/cart.ts:12:5", "src/cart.ts:12:5"],
    ["src/cart.ts:12-20", "src/cart.ts:12-20", "src/cart.ts:12"],
    ["see src/cart.ts#L12-L20.", "src/cart.ts#L12-L20", "src/cart.ts:12"],
    ["  File \"tests/test_cart.py\", line 12, in test", "tests/test_cart.py\", line 12", "tests/test_cart.py:12"],
    ["ERROR in ./src/cart.ts 12:5-10", "./src/cart.ts 12:5-10", "src/cart.ts:12:5"],
    ["  --> crates/core/main.rs:4:2", "crates/core/main.rs:4:2", "crates/core/main.rs:4:2"],
    ["+++ b/src/cart.ts", "b/src/cart.ts", "src/cart.ts"],
    ["src/components/", "src/components/", "src/components/"],
    ["cd src/components && ls", "src/components", "src/components/"],
  ])("%s", async (text, shown, file) => {
    expect(await links(text)).toEqual([{ text: shown, to: file }]);
  });

  it("can have any letter in its name, and the text after it does not matter", async () => {
    expect(await to("open My Project/notes for today.md and it's here/a b.ts:3, then")).toEqual(["My Project/notes for today.md", "it's here/a b.ts:3"]);
    expect(await to(`${top}/My Project/notes for today.md is new`.replaceAll("\\", "/"))).toEqual(["My Project/notes for today.md"]);
    expect(await to("app/(auth)/[id]/page.tsx (routes/$id.tsx) packages/@shop/ui/index.css")).toEqual(["app/(auth)/[id]/page.tsx", "routes/$id.tsx", "packages/@shop/ui/index.css"]);
    expect(await to("已保存到文档/日报.md，请查看a.md已保存")).toEqual(["文档/日报.md", "a.md"]);
    expect(await to("docs/party 🎉.md:2 and docs/cafe\u0301.md")).toEqual(process.platform !== "linux" ? ["docs/party 🎉.md:2", "docs/café.md"] : ["docs/party 🎉.md:2"]);
    expect(await to('"docs/caf\\303\\251.md" | 2 +-')).toEqual(["docs/café.md"]);
  });

  it.skipIf(WINDOWS)("is found as a shell writes it", async () => {
    expect(await links("cat My\\ Project/notes\\ for\\ today.md | wc")).toEqual([{ text: "My Project/notes for today.md", to: "My Project/notes for today.md" }]);
    expect(await to("cat 'My Project/notes for today.md'")).toEqual(["My Project/notes for today.md"]);
    expect(await to(`file://${encodeURI(top)}/src/cart.ts:7`)).toEqual(["src/cart.ts:7"]);
  });

  it("is found in what git says about a file that has moved", async () => {
    expect(await to("rename src/{utils => components}/ui/Menu.tsx (98%)")).toEqual(["src/components/ui/Menu.tsx"]);
  });
});

describe("a path that takes several rows", () => {
  const whole = "src/components/layout/TerminalPane.tsx";

  it("is one link wherever the terminal has wrapped it", async () => {
    for (let cols = 12; cols < 60; cols++) {
      const rows = screen(`at ${whole}:12:5 now`, cols);
      for (let row = 0; row < rows.length; row++) {
        const text = rows[row].text.trim();
        const found = await to(`at ${whole}:12:5 now`, { cols, row });
        expect(found, `${cols} columns, row ${row}: ${text}`).toEqual(/^(?:now|now|w|ow|)$/.test(text) ? [] : [`${whole}:12:5`]);
      }
    }
  });

  it("is one link wherever a program has cut it, with whatever it draws beside it", async () => {
    const drawn = [
      (part: string) => `      ${part}`,
      (part: string) => `│ ${part.padEnd(44)} │`,
      (part: string) => `▌ ${part}`,
      (part: string) => `| ok | ${part.padEnd(44)} | 12 |`,
      (part: string) => `other text │ ${part.padEnd(44)} │ of another pane`,
    ];
    for (const draw of drawn) {
      for (let cut = 1; cut < whole.length; cut++) {
        const text = [whole.slice(0, cut), `${whole.slice(cut)}:7`].map(draw).join("\n");
        for (const row of [0, 1]) {
          const [link, ...others] = await links(text, { row });
          expect([link?.to, others.length], text).toEqual([`${whole}:7`, 0]);
          // All of it is marked, and nothing that stands beside it.
          expect(link.text, text).toBe(`${whole}:7`);
        }
      }
    }
  });

  it("can be broken at its spaces", async () => {
    const text = "⏺ Update(My Project/notes\n      for today.md)";
    expect(await to(text)).toEqual(["My Project/notes for today.md"]);
    expect(await to(text, { row: 1 })).toEqual(["My Project/notes for today.md"]);
    const long = `${top}/My Project/notes for today.md`.replaceAll("\\", "/");
    const words = long.split(" ").join("\n  ");
    expect(await to(words, { row: words.split("\n").length - 2 })).toEqual(["My Project/notes for today.md"]);
  });

  it("goes on in a row that the terminal has wrapped as well", async () => {
    const text = "⏺ Update(src/components/layout/Term\n      inalPane.tsx) and see https://github.com/anthropics/claude-code/issues/480";
    expect(await to(text, { cols: 60 })).toEqual([whole]);
    expect(await to(text, { cols: 60, row: 1 })).toEqual([whole]);
  });

  it("is not made of two files below each other", async () => {
    const list = "src/App.tsx\nsrc/cart.ts\nsrc/compose.ts";
    expect(await to(list)).toEqual(["src/App.tsx"]);
    expect(await to(list, { row: 1 })).toEqual(["src/cart.ts"]);
  });
});

describe("a path that was cut off", () => {
  it.each([
    [" .../components/layout/Panes.tsx | 12 ++--", ".../components/layout/Panes.tsx", "src/components/layout/Panes.tsx"],
    ["…/layout/Panes.tsx:12", "…/layout/Panes.tsx:12", "src/components/layout/Panes.tsx:12"],
    ["…nents/layout/Panes.tsx:12", "…nents/layout/Panes.tsx:12", "src/components/layout/Panes.tsx:12"],
    ["src/…/Panes.tsx changed", "src/…/Panes.tsx", "src/components/layout/Panes.tsx"],
    ["~/other/.../layout/Panes.tsx", "~/other/.../layout/Panes.tsx", null],
    ["~/op/.../layout/Panes.tsx in shop", "~/op/.../layout/Panes.tsx", null],
    ["~/shop/.../layout/Panes.tsx", "~/shop/.../layout/Panes.tsx", "src/components/layout/Panes.tsx"],
    ["~/sh.../layout/Panes.tsx", "~/sh.../layout/Panes.tsx", "src/components/layout/Panes.tsx"],
    ["src/components/lay…", "src/components/lay…", "src/components/layout/"],
    ["src/components/layout/Pan… | 3 +", "src/components/layout/Pan…", "src/components/layout/Panes.tsx"],
    ["layout/Panes.tsx:9", "layout/Panes.tsx:9", "src/components/layout/Panes.tsx:9"],
    ["Panes.tsx:9: no", "Panes.tsx:9", "src/components/layout/Panes.tsx:9"],
    ["#12 /app/src/components/layout/Panes.tsx:3:1", "/app/src/components/layout/Panes.tsx:3:1", "src/components/layout/Panes.tsx:3:1"],
    ["webpack:///./src/cart.ts:3", "/./src/cart.ts:3", "src/cart.ts:3"],
  ])("%s", async (text, shown, file) => {
    expect(await links(text)).toEqual(file ? [{ text: expect.stringContaining(shown), to: file }] : []);
  });

  it("offers every file that fits, the nearest first", async () => {
    expect(await links("index.ts:3")).toEqual([{ text: "index.ts:3", to: "src/pages/index.ts:3", others: ["src/server/index.ts"] }]);
    expect(await links("src/com…")).toEqual([{ text: "src/com…", to: "src/components/", others: ["src/compose.ts"] }]);
  });
});

describe("what is no file", () => {
  it.each(["and/or 10 km/s use /clear", "Node.js 24.1.0 and e.g. this", "it is src/absent.ts:3", "/usr/lib/absent/index.js", "version 1.2.3, ratio 3:4, db:5432", "the src and tests are here", "10.0.0.1:80 git@github.com:22", "…", "...", "~", "/"])("%s", async (text) => {
    expect(await to(text)).toEqual([]);
  });

  it("is left alone where something else has it", async () => {
    const rows = screen("https://x.dev/src/cart.ts");
    expect(await findFiles(rows, 0, { folders: [top] }, disk, () => true)).toEqual([]);
  });
});

describe("the output of commands that list files", () => {
  it("has a link for every name, with its spaces", async () => {
    expect(await to("Makefile        My Project      a.md            src", { lists: true })).toEqual(["Makefile", "My Project/", "a.md", "src/"]);
    expect(await to("src/   Makefile*   .env@", { lists: true })).toEqual(["src/", "Makefile", ".env"]);
    expect(await to("drwxr-xr-x@  3 sam  staff   96 Dec 23 18:03 My Project", { lists: true })).toEqual(["My Project/"]);
  });

  it("has the numbers of lines below the name of their file", async () => {
    const found = "src/cart.ts\n12:  const total = 0\n15-  return total\n--\n88:3:  total()";
    expect(await links(found, { row: 1 })).toEqual([{ text: "12", to: "src/cart.ts:12" }]);
    expect(await links(found, { row: 4 })).toEqual([{ text: "88:3", to: "src/cart.ts:88:3" }]);
    expect(await links("src/cart.ts\n  12:5  error  'x' is unused  no-unused-vars", { row: 1 })).toEqual([{ text: "12:5", to: "src/cart.ts:12:5" }]);
    expect(await links("It took\n12: long", { row: 1 })).toEqual([]);
  });
});
