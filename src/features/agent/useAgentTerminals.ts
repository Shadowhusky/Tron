import { useState } from "react";
import { IPC } from "../../constants/ipc";
import { useLayout } from "../../contexts/LayoutContext";
import { useHandler } from "../../hooks/useHandler";
import { whenMounted } from "../../services/keys";
import { readScreenBuffer, readWait } from "../../services/terminalBuffer";
import { leaves } from "../../utils/machines";
import { getRecentCompletedBlocks } from "../../services/blocks";
import { printedText } from "../terminal/printedText";
import { AgentTerminals, type Ended } from "./terminals";

const invoke = (channel: string, data: unknown) => window.electron!.ipcRenderer.invoke(channel, data);
const atPrompt = (id: string): Promise<boolean | null> => invoke(IPC.TERMINAL_AT_PROMPT, id).catch(() => null);

/** The last lines on screen, or of the output where no screen is drawn. */
async function read(sessionId: string, lines: number): Promise<string> {
  const screen = readScreenBuffer(sessionId, lines);
  if (screen) return screen;
  try {
    return (await invoke(IPC.TERMINAL_READ_HISTORY, { sessionId, lines })) || "(No output yet)";
  } catch (error) {
    return `(Read terminal error: ${(error as Error).message})`;
  }
}

function last(sessionId: string): Ended | null {
  const [block] = getRecentCompletedBlocks(sessionId, 1);
  return block ? { id: block.id, code: block.exitCode, output: printedText(sessionId, block) } : null;
}

/** The terminals that the agent of a session works in. */
export function useAgentTerminals(sessionId: string): AgentTerminals {
  const { sessions, tabs, activeTabId, openFolder, canOpenBelow, renameTab, closePane } = useLayout();

  const open = useHandler(async (name: string) => {
    const cwd = await invoke(IPC.TERMINAL_GET_CWD, sessionId).catch(() => "");
    const id = await openFolder(sessionId, cwd || sessions.get(sessionId)?.cwd || "", name, "below");
    await Promise.all([atPrompt(id), whenMounted(id)]);
    return id;
  });
  const canOpen = useHandler(() => canOpenBelow(sessionId));
  const rename = useHandler((id: string, name: string) => renameTab(id, name, { force: true }));
  const close = useHandler((id: string) => void closePane(id, true));
  const isThere = useHandler((id: string) => sessions.has(id));
  const hasEnded = useHandler((id: string) => sessions.get(id)?.exited != null);
  const isInFront = useHandler((id: string) => tabs.some((tab) => tab.id === activeTabId && leaves(tab.root).some((pane) => pane.sessionId === id)));

  const [terminals] = useState(() => new AgentTerminals(sessionId, {
    open, canOpen, rename, close, isThere, hasEnded, isInFront, asks: readWait, last, read,
    // A shell inside of ssh or docker takes commands as well.
    waits: async (id) => {
      const waits = await atPrompt(id);
      return waits === false && readWait(id) === "shell" ? true : waits;
    },
  }));
  return terminals;
}
