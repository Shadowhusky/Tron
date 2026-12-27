import type { LayoutNode, Tab, TerminalSession } from "../types";
import { leaves } from "./machines";

/** What is kept of the layout, keyed by session as every version wrote it. */
export function savedLayout(tabs: Tab[], activeTabId: string, tabHistory: string[], sessions: Map<string, TerminalSession>) {
  const open = tabs.flatMap((tab) => leaves(tab.root)).flatMap(({ sessionId }) => sessions.get(sessionId) ?? []);
  const each = <T>(pick: (session: TerminalSession) => T) =>
    Object.fromEntries(open.flatMap((session) => {
      const value = pick(session);
      return value === undefined ? [] : [[session.id, value]];
    }));
  return {
    tabs,
    activeTabId,
    tabHistory: tabHistory.slice(-50),
    sessionCwds: each((s) => s.cwd || ""),
    // Keys stay in the settings file.
    sessionConfigs: each((s) => s.aiConfig && { ...s.aiConfig, apiKey: undefined }),
    sessionInteractions: each((s) => s.interactions),
    sessionSummaries: each((s) => ({ summary: s.contextSummary, sourceLength: s.contextSummarySourceLength })),
    sessionSSHProfileIds: each((s) => s.sshProfileId || undefined),
    sessionRemoteUrls: each((s) => s.remoteUrl || undefined),
    sessionsInApp: each((s) => s.inApp),
    sessionsFrom: each((s) => s.from),
    sessionAttempts: each((s) => s.attempt),
    sessionTitles: each((s) => s.title),
    sessionTitleLocked: each((s) => s.titleLocked || undefined),
  };
}

/** When it was kept. Older versions did not write that down. */
export interface Dated {
  savedAt?: number;
}

function soundNode(node: LayoutNode | undefined): LayoutNode | null {
  if (node?.type === "leaf") return typeof node.sessionId === "string" ? node : null;
  if (node?.type !== "split" || !Array.isArray(node.children)) return null;
  const children = node.children.map(soundNode).filter((child) => child !== null);
  if (children.length < 2) return children[0] ?? null;
  return children.length === node.children.length ? { ...node, children } : { ...node, children, sizes: children.map(() => 100 / children.length) };
}

/** Reads what was kept. A tab that cannot be read is left out and does not take the others with it. */
export function readLayout(text: string | null) {
  let kept: (Partial<ReturnType<typeof savedLayout>> & Dated) | null;
  try {
    kept = JSON.parse(text ?? "null");
  } catch {
    return null;
  }
  if (!Array.isArray(kept?.tabs)) return null;
  const tabs = kept.tabs.flatMap((tab) => {
    const root = soundNode(tab?.root);
    return root && typeof tab.id === "string" ? [{ ...tab, root }] : [];
  });
  return { ...kept, tabs, tabHistory: Array.isArray(kept.tabHistory) ? kept.tabHistory : [] };
}
