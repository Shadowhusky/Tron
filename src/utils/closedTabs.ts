import type { LayoutNode, Tab } from "../types";
import { leaves } from "./machines";

type Leaf = Extract<LayoutNode, { type: "leaf" }>;

/** Something closed a moment ago. Its shells still run, so it can come back as it was. */
export interface Closed {
  id: string;
  /** Whole sessions with their places in the list. */
  tabs: { tab: Tab; index: number }[];
  /** One pane of a session that stays open, and the layout with and without it. */
  pane?: { tabId: string; leaf: Leaf; before: LayoutNode; after: LayoutNode };
}

const PASSING = new Set(["settings", "ssh-connect"]);
export const isSession = (tab: Tab) => leaves(tab.root).some((leaf) => !PASSING.has(leaf.contentType ?? ""));

export const panesOf = ({ tabs, pane }: Closed): Leaf[] => [...tabs.flatMap(({ tab }) => leaves(tab.root)), ...(pane ? [pane.leaf] : [])];

const shape = (node: LayoutNode): string =>
  node.type === "leaf" ? node.sessionId : `${node.direction}(${node.children.map(shape).join()})`;

/** The list with everything back in its place, and the session to go to. `newId` is for a pane whose place is gone. */
export function putBack(tabs: Tab[], { tabs: gone, pane }: Closed, newId: string): { tabs: Tab[]; show?: string } {
  const all = [...tabs];
  for (const { tab, index } of gone) all.splice(index, 0, tab);
  if (!pane) return { tabs: all, show: gone.length === 1 ? gone[0].tab.id : undefined };

  const { leaf, before, after, tabId } = pane;
  const at = all.findIndex((tab) => tab.id === tabId);
  if (at >= 0 && shape(all[at].root) === shape(after)) {
    all[at] = { ...all[at], root: before, activeSessionId: leaf.sessionId, maximizedSessionId: null };
    return { tabs: all, show: tabId };
  }
  all.splice(at < 0 ? all.length : at + 1, 0, { id: newId, title: "Terminal", root: leaf, activeSessionId: leaf.sessionId });
  return { tabs: all, show: newId };
}

/** Closing can be taken back for a moment, so it asks only about what would be gone after that. */
export function closeQuestion(count: number, unsaved: string | null, running: string[]): [title: string, detail: string] | null {
  if (unsaved) return ["Close without saving?", unsaved];
  if (!running.length) return null;
  const more = running.length - 1;
  return [
    count === 1 ? "Close this session?" : `Close ${count} sessions?`,
    more ? `${running[0]} and ${more} more are still running.` : `${running[0]} is still running.`,
  ];
}
