import { useEffect, useRef } from "react";
import { useLayout } from "../contexts/LayoutContext";
import { aiService } from "../services/ai";
import { getRecentCompletedBlocks, runningCommand } from "../services/blocks";
import { readScreenBuffer } from "../services/terminalBuffer";
import { stripAnsi } from "../utils/contextCleaner";
import { nameFromCommand } from "../utils/machines";
import { useHandler } from "./useHandler";

const UNNAMED = "Terminal";
/** A line of a shell that says nothing of its commands. */
const TYPED = /^.*?[$%#>❯]\s+(\S.*)$/;
const ECHO = 200;
const ENOUGH_TO_GO_ON = 60_000;

/** Names a session after its first command, and after a minute asks the model for a better name. */
export function useSessionNaming(sessionId: string) {
  const { tabs, sessions, isTabTitleLocked, lockTabTitle, renameTab } = useLayout();
  const named = useRef(false);
  const unnamed = useHandler(() => {
    const tab = tabs.find((t) => t.activeSessionId === sessionId);
    return !isTabTitleLocked(sessionId) && (!tab || tab.title === UNNAMED);
  });

  const nameAfterCommand = useHandler(() => {
    if (named.current || !unnamed()) return;
    setTimeout(() => {
      const last = readScreenBuffer(sessionId, 5)?.split("\n").filter((line) => line.trim()).at(-1);
      const typed = runningCommand(sessionId) ?? getRecentCompletedBlocks(sessionId, 1)[0]?.command ?? TYPED.exec(last ?? "")?.[1];
      const name = nameFromCommand(typed ?? "");
      if (!name) return;
      named.current = true;
      renameTab(sessionId, name);
    }, ECHO);
  });

  const nameAfterWork = useHandler(async () => {
    if (!unnamed()) return;
    const seen = stripAnsi((await window.electron?.ipcRenderer?.getHistory?.(sessionId)) ?? "").trim();
    if (seen.length < 50) return;
    const name = await aiService.generateTabName(seen, sessions.get(sessionId)?.aiConfig);
    if (!name || !unnamed()) return;
    renameTab(sessionId, name);
    lockTabTitle(sessionId);
  });
  useEffect(() => {
    const timer = setTimeout(() => void nameAfterWork().catch(() => {}), ENOUGH_TO_GO_ON);
    return () => clearTimeout(timer);
  }, [nameAfterWork, sessionId]);

  return nameAfterCommand;
}
