import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowDown, SquarePen, X } from "lucide-react";
import { useAgent } from "../../../contexts/AgentContext";
import { useLayout } from "../../../contexts/LayoutContext";
import { useMachines } from "../../../contexts/MachineContext";
import type { AssistantMode, Attachment } from "../assistant";
import { ThreadContext, type ThreadActions } from "../threadContext";
import { readThread, type Section } from "../threadModel";
import { useFollow } from "../useFollow";
import { ThreadEmpty } from "./ThreadEmpty";
import { ThreadSection } from "./ThreadSection";

export interface AgentThreadProps {
  sessionId: string;
  /** Puts text in the box for the person to finish or send. */
  onUse: (text: string, opts?: { mode?: AssistantMode; attachment?: Attachment | null }) => void;
  /** Runs a prompt right away. */
  onAsk: (prompt: string) => void;
  onNew: () => void;
  /** Missing when the conversation is the whole screen. */
  onClose?: () => void;
}

const LONGEST_ANNOUNCEMENT = 500;
/** A queued request starts this soon after the one before it. */
const QUEUED = 1500;

function keepReading() {
  let before: Section[] = [];
  return (...[steps, now]: Parameters<typeof readThread>) => (before = readThread(steps, now, before));
}

/** The newest step, then the answer once it is complete. Never single words of it. */
function announce(section: Section | undefined): string {
  const item = section?.items.at(-1);
  if (!item) return "";
  if (item.kind === "step") return `${item.verb} ${item.folder}${item.name} ${item.state === "running" ? "" : item.result}`.trim();
  if (item.kind === "answer") return item.growing ? "Answering" : item.text.slice(0, LONGEST_ANNOUNCEMENT);
  return item.kind === "plan" ? "" : item.text;
}

function moveFocus(e: KeyboardEvent<HTMLElement>) {
  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("button.step-line, .thread-starters > button")];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  if (at < 0) return;
  e.preventDefault();
  rows[at + (e.key === "ArrowDown" ? 1 : -1)]?.focus();
}

/** What the agent did in this session, one section for each request. */
export const AgentThread = (props: AgentThreadProps) => <Sheet key={props.sessionId} {...props} />;

function Sheet({ sessionId, onUse, onAsk, onNew, onClose }: AgentThreadProps) {
  const { agentThread, isAgentRunning, pendingCommand, scrollPosition, setScrollPosition } = useAgent(sessionId);
  const { sessions } = useLayout();
  const { colour } = useMachines().machineOf(sessionId);
  const cwd = sessions.get(sessionId)?.cwd;

  const [read] = useState(keepReading);
  const sections = useMemo(
    () => read(agentThread, { running: isAgentRunning, pending: pendingCommand, cwd }),
    [read, agentThread, isAgentRunning, pendingCommand, cwd],
  );
  const count = sections.length;

  // Earlier requests fold once the view has moved on, so nothing changes under someone's eyes.
  const [folded, setFolded] = useState(count - 1);
  const { scroller, content, away, follow, hold } = useFollow({
    saved: scrollPosition,
    onSave: setScrollPosition,
    onSettled: () => setFolded(count - 1),
  });

  // Sizes have to be known before anything off screen may be skipped, or a restored position would be off.
  const [measured, setMeasured] = useState(false);
  useEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setMeasured(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  const shown = useRef(count);
  const endedAt = useRef(0);
  useEffect(() => {
    if (!isAgentRunning) endedAt.current = Date.now();
  }, [isAgentRunning]);
  useEffect(() => {
    const queued = away && Date.now() - endedAt.current < QUEUED;
    if (count > shown.current && !queued) follow();
    shown.current = count;
  }, [count, away, follow]);

  const latest = useRef({ onUse, onAsk });
  useEffect(() => {
    latest.current = { onUse, onAsk };
  });
  const put = useCallback<ThreadActions["put"]>((text, opts) => latest.current.onUse(text, opts), []);
  const ask = useCallback((prompt: string) => latest.current.onAsk(prompt), []);
  const actions = useMemo(() => ({ sessionId, put, ask, hold }), [sessionId, put, ask, hold]);

  return (
    <ThreadContext value={actions}>
      <section
        className="thread"
        data-line={colour}
        data-measured={measured || undefined}
        data-closes={!!onClose || undefined}
        data-testid="agent-overlay"
        aria-label="Conversation"
      >
        <div className="thread-scroll" ref={scroller} onKeyDown={moveFocus}>
          <div ref={content}>
            {count === 0 ? (
              <ThreadEmpty />
            ) : (
              sections.map((section, i) => (
                <ThreadSection key={section.key} section={section} last={i === count - 1} folds={i < Math.min(folded, count - 1)} />
              ))
            )}
          </div>
        </div>
        <div className="thread-tools">
          {count > 0 && (
            <button
              type="button"
              className="icon-button"
              data-testid="agent-clear"
              aria-label="New conversation"
              title={isAgentRunning ? "Stop the agent to start a new conversation" : "New conversation"}
              disabled={isAgentRunning}
              onClick={onNew}
            >
              <SquarePen />
            </button>
          )}
          {onClose && (
            <button type="button" className="icon-button" data-testid="agent-minimize" aria-label="Close" title="Close" onClick={onClose}>
              <X />
            </button>
          )}
        </div>
        {away && (
          <button type="button" className="jump" aria-label="Go to the newest line" title="Go to the newest line" onClick={follow}>
            <ArrowDown />
          </button>
        )}
        <p className="sr-only" role="status" aria-live="polite">{announce(sections.at(-1))}</p>
      </section>
    </ThreadContext>
  );
}
