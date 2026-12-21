import type { Tab, TerminalSession } from "../types";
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
    sessionTitles: each((s) => s.title),
    sessionTitleLocked: each((s) => s.titleLocked || undefined),
  };
}
