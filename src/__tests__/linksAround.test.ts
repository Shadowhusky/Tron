import { afterEach, describe, expect, it, vi } from "vitest";
import { around } from "../features/terminal/links/around";
import { followByLists } from "../features/terminal/links/disk";
import { makeRow } from "../features/terminal/links/rows";
import { clearBlocks, createBlockCapture, getBlocks } from "../services/blocks";

const rows = (text: string) => text.split("\n").map((line) => makeRow([...line].map((chars) => ({ chars, width: 1 }))));

/** What a row starts from when `command` ran in /shop and its shell is in /shop/src by now. */
function look(command: string, output = "x", row = 0) {
  const print = createBlockCapture("s");
  print("\x1b]1337;TronBlockStart;7;1;clear\x07\x1b]1337;TronBlockEnd;7;1;0;%2Fshop\x07");
  print(`\x1b]1337;TronBlockStart;7;2;${encodeURIComponent(command)}\x07\x1b]1337;TronBlockEnd;7;2;0;%2Fshop%2Fsrc\x07`);
  return around("s", getBlocks("s").at(-1)!, "/home/sam", rows(output), row);
}
afterEach(() => clearBlocks("s"));

describe("the folders that paths in an output start from", () => {
  it("are the one that its command ran in, then the others", () => {
    expect(look("npm test")).toEqual({ folders: ["/shop", "/shop/src", "/home/sam"], lists: false, windows: false });
    expect(look("cd web && npx tsc").folders[0]).toBe("/shop/web");
    expect(around("none", null, "/home/sam", rows("x"), 0)).toMatchObject({ folders: ["/home/sam"], lists: false });
    expect(around("none", null, null, rows("x"), 0).folders).toEqual([]);
  });

  it("are the ones that a list was asked for", () => {
    expect(look("ls papers; cd src")).toMatchObject({ folders: ["/shop/papers", "/shop/src", "/shop", "/home/sam"], lists: true });
    expect(look("cd web && LC_ALL=C ls -la 'My Project' docs\\ old").folders.slice(0, 2)).toEqual(["/shop/web/My Project", "/shop/web/docs old"]);
    expect(look("ls -R", "./src:\na.ts\n\n./src/ui:\nMenu.tsx", 4).folders[0]).toBe("/shop/src/ui");
    expect(look("git status --short")).toMatchObject({ folders: ["/shop", "/shop/src", "/home/sam"], lists: true });
    expect(look("git commit -m ls").lists).toBe(false);
  });
});

describe("an older Tron, which can only list folders", () => {
  const FILES: Record<string, { name: string; isDirectory: boolean }[]> = {
    "/": [{ name: "shop", isDirectory: true }],
    "/shop": [{ name: "src", isDirectory: true }, { name: "a b.md", isDirectory: false }, { name: "a", isDirectory: false }],
    "/shop/src": [{ name: "Panes.tsx", isDirectory: false }],
  };
  const list = vi.fn(async (folder: string) => FILES[folder] ?? null);

  it("is followed folder by folder", async () => {
    const asks = ["src/Panes.tsx:12", "./a b.md", "src/Pan…", "nowhere/x", "src/"].map((text) => ({ folder: 0, text }));
    expect(await followByLists(list, ["/shop"], asks)).toEqual([
      { folder: "/shop/src", used: 4, names: [{ name: "Panes.tsx", isDirectory: false }] },
      { folder: "/shop", used: 2, names: [{ name: "a b.md", isDirectory: false }, { name: "a", isDirectory: false }] },
      { folder: "/shop/src", used: 4, names: [{ name: "Panes.tsx", isDirectory: false }] },
      null,
      { folder: "/shop/src", used: 4, names: [] },
    ]);
    expect(list.mock.calls.flat().sort()).toEqual(["/shop", "/shop/src"]);
    const [lead] = await followByLists(list, ["/"], [{ folder: 0, text: "shop/a" }]);
    expect(lead).toMatchObject({ folder: "/shop", used: 5 });
    expect(lead!.names.map(({ name }) => name)).toEqual(["a b.md", "a"]);
  });
});
