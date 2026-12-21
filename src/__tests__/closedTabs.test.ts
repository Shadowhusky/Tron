import { describe, expect, it } from "vitest";
import type { LayoutNode, Tab } from "../types";
import { closeQuestion, isSession, putBack, type Closed } from "../utils/closedTabs";
import { removePaneFromTree } from "../utils/paneNav";

const pane = (sessionId: string) => ({ type: "leaf", sessionId }) as const;
const split = (...children: LayoutNode[]): LayoutNode => ({ type: "split", direction: "horizontal", children, sizes: children.map(() => 100 / children.length) });
const tab = (id: string, root: LayoutNode = pane(id)): Tab => ({ id, title: id, root, activeSessionId: id });
const ids = (tabs: Tab[]) => tabs.map((t) => t.id).join("");

describe("bringing back what was closed", () => {
  it("puts sessions where they were, whatever the order of closing", () => {
    const [a, b, c, d] = ["a", "b", "c", "d"].map((id) => tab(id));
    expect(ids(putBack([a, d], { id: "", tabs: [{ tab: b, index: 1 }, { tab: c, index: 2 }] }, "new").tabs)).toBe("abcd");
    expect(ids(putBack([], { id: "", tabs: [{ tab: d, index: 3 }] }, "new").tabs)).toBe("d");
  });

  it("goes to a session that comes back alone, and stays where it is when several do", () => {
    const one: Closed = { id: "", tabs: [{ tab: tab("b"), index: 1 }] };
    expect(putBack([tab("a")], one, "new").show).toBe("b");
    expect(putBack([tab("a")], { id: "", tabs: [...one.tabs, { tab: tab("c"), index: 2 }] }, "new").show).toBeUndefined();
  });

  const before = split(pane("x"), split(pane("y"), pane("z")));
  const after = removePaneFromTree(before, "y")!;
  const closed: Closed = { id: "", tabs: [], pane: { tabId: "a", leaf: pane("y"), before, after } };

  it("gives a pane its old place back", () => {
    const { tabs, show } = putBack([tab("a", after)], closed, "new");
    expect(tabs).toHaveLength(1);
    expect(tabs[0]).toMatchObject({ root: before, activeSessionId: "y" });
    expect(show).toBe("a");
  });

  it("opens a pane beside its session when the panes have changed since", () => {
    const { tabs, show } = putBack([tab("a", pane("x")), tab("b")], closed, "new");
    expect(ids(tabs)).toBe("anewb");
    expect(show).toBe("new");
    expect(putBack([tab("b")], closed, "new").tabs[1].root).toEqual(pane("y"));
  });
});

describe("the question before closing", () => {
  it("is only asked when something would be lost", () => {
    expect(closeQuestion(1, null, [])).toBeNull();
    expect(closeQuestion(1, null, ["npm run dev"])).toEqual(["Close this session?", "npm run dev is still running."]);
    expect(closeQuestion(3, null, ["vim", "make"])).toEqual(["Close 3 sessions?", "vim and 1 more are still running."]);
    expect(closeQuestion(1, "Changes in a.ts are not saved.", ["vim"])?.[1]).toBe("Changes in a.ts are not saved.");
  });

  it("does not count settings as a session", () => {
    expect(isSession(tab("a"))).toBe(true);
    expect(isSession(tab("s", { type: "leaf", sessionId: "settings", contentType: "settings" }))).toBe(false);
  });
});
