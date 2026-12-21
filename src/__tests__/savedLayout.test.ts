import { describe, expect, it } from "vitest";
import { readLayout } from "../utils/savedLayout";

const leaf = (sessionId: string) => ({ type: "leaf", sessionId });
const tab = (id: string, root: unknown = leaf(id)) => ({ id, title: id, root, activeSessionId: id });
const read = (layout: unknown) => readLayout(JSON.stringify(layout));

describe("reading the kept layout", () => {
  it("gives back a sound one as it was", () => {
    const layout = {
      tabs: [tab("a"), tab("b", { type: "split", direction: "horizontal", children: [leaf("b"), leaf("c")], sizes: [30, 70] })],
      activeTabId: "b",
      tabHistory: ["a"],
      sessionCwds: { a: "/tmp" },
    };
    expect(read(layout)).toEqual(layout);
  });

  it("leaves out only the tabs that cannot be read", () => {
    const damaged = [null, "tab", { id: "x" }, tab("y", { type: "grid", children: [] }), tab("z", { type: "split" }), tab("w", { type: "leaf" }), { ...tab("v"), id: 7 }];
    expect(read({ tabs: [...damaged, tab("a")] })?.tabs).toEqual([tab("a")]);
  });

  it("keeps the panes next to one that cannot be read, in equal parts", () => {
    const split = (...children: unknown[]) => ({ type: "split", direction: "vertical", children, sizes: children.map((_, i) => i) });
    expect(read({ tabs: [tab("a", split(leaf("a"), null, leaf("b")))] })?.tabs[0].root).toMatchObject({ children: [leaf("a"), leaf("b")], sizes: [50, 50] });
    expect(read({ tabs: [tab("a", split(leaf("a"), split(null)))] })?.tabs[0].root).toEqual(leaf("a"));
  });

  it("says when there is nothing to read, so that the copy in the file is used", () => {
    expect([null, "", "{\"tabs\": [{", "5", "null", "{\"tabs\":\"oops\"}"].map(readLayout)).toEqual(Array(6).fill(null));
    expect(read({ tabs: [], tabHistory: "oops" })).toEqual({ tabs: [], tabHistory: [] });
  });
});
