import { useEffect, useReducer } from "react";
import { useStatuses } from "../../contexts/MachineContext";
import { agentToRead } from "../../services/agentActivity";
import type { AppSession } from "../../services/appSessions";
import { getRecentCompletedBlocks, isAtPrompt } from "../../services/blocks";
import { useLastSaid } from "../../services/lastSaid";
import { readScreenBuffer } from "../../services/terminalBuffer";

const EVERY_MS = 1_000;

/** What a program printed last. An empty prompt says nothing, but the command before it does. */
function lastLine(sessionId: string): string {
  if (isAtPrompt(sessionId)) return getRecentCompletedBlocks(sessionId, 1)[0]?.command ?? "";
  const lines = readScreenBuffer(sessionId, 12)?.split("\n") ?? [];
  return lines.map((l) => l.trim()).filter(Boolean).at(-1) ?? "";
}
/** What it is about stands below the question, as far as there is something. */
const inOneLine = (asks: string) => asks.split("\n").slice(1).join(" ").trim() || asks;

/** What goes on in a session, for telling them apart without opening them. `inApp` is one that is not open here. */
export function SessionLine({ sessionId, inApp }: { sessionId: string; inApp?: AppSession }) {
  const status = useStatuses().get(sessionId);
  const asks = inApp ? inApp.needsYou && inApp.asks : status?.permission && status.asks;
  const [, look] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(look, EVERY_MS);
    return () => clearInterval(timer);
  }, []);
  const said = useLastSaid(sessionId, !!agentToRead(sessionId));
  // The row keeps the place for it, so that the name stays where it is.
  if (said === undefined && !asks) return <small data-said>{"\u00a0"}</small>;
  if (asks || said) return <small data-said>{asks ? inOneLine(asks) : said!.isAsked ? `You: ${said!.text}` : said!.text || "Nothing said yet"}</small>;
  const line = lastLine(sessionId);
  return line ? <small>{line}</small> : null;
}
