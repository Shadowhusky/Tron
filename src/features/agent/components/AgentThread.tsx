import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { flushSync } from "react-dom";
import { ArrowDown, SquarePen, X } from "lucide-react";
import { FindBar, type Finding } from "../../../components/ui/FindBar";
import { STORAGE_KEYS } from "../../../constants/storage";
import { useAgent } from "../../../contexts/AgentContext";
import { useLayout } from "../../../contexts/LayoutContext";
import { useMachines } from "../../../contexts/MachineContext";
import { giveKeysBack } from "../../../services/keys";
import { isOverSsh } from "../../../utils/machines";
import { whenIdle } from "../../../utils/whenIdle";
import type { AgentStep } from "../../../types";
import type { AssistantMode, Attachment } from "../assistant";
import { ThreadContext, type ThreadActions } from "../threadContext";
import { countSections, readThread, type Along, type Now, type Section } from "../threadModel";
import { useFindText } from "../useFindText";
import { useFollow } from "../useFollow";
import { ThreadEmpty } from "./ThreadEmpty";
import { ThreadSection } from "./ThreadSection";

export interface AgentThreadProps {
  sessionId: string;
  /** Puts text in the box for the person to finish or send. */
  onUse: (text: string, opts?: { mode?: AssistantMode; attachment?: Attachment | null }) => void;
  /** Runs a prompt right away. */
  onAsk: (prompt: string, along?: Along) => void;
  onNew: () => void;
  /** Missing when the conversation is the whole screen. */
  onClose?: () => void;
}

const LONGEST_ANNOUNCEMENT = 500;
/** So many requests fill the sheet when a conversation is loaded. This many more are added above them at a time. */
const FIRST = 4;
const MORE = 5;
/** A queued request starts this soon after the one before it. */
const QUEUED = 1500;

function keepReading() {
  let before: Section[] = [];
  return (steps: AgentStep[], now: Now, from: number) => (before = readThread(steps, now, before, from));
}

/** The first request that is drawn. A long conversation shows its end at once and the rest a moment later. */
function useFrom(count: number, whole: boolean) {
  const [drawn, setDrawn] = useState({ count: 0, from: 0 });
  if (count !== drawn.count) {
    const loaded = !whole && count - drawn.count > FIRST;
    setDrawn({ count, from: loaded ? count - FIRST : Math.min(drawn.from, count) });
  }
  const { from } = drawn;
  useEffect(() => {
    if (from) return whenIdle(() => setDrawn((now) => ({ ...now, from: Math.max(0, now.from - MORE) })));
  }, [from]);
  return from;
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
  const { agentThread, isAgentRunning, pendingCommand, pendingKind, scrollPosition, setScrollPosition } = useAgent(sessionId);
  const { sessions } = useLayout();
  const { colour } = useMachines().machineOf(sessionId);
  const session = sessions.get(sessionId);
  const cwd = session?.cwd;
  const isSsh = isOverSsh(session);

  const [read] = useState(keepReading);
  const count = useMemo(() => countSections(agentThread, isAgentRunning), [agentThread, isAgentRunning]);
  const from = useFrom(count, typeof scrollPosition === "number");
  const sections = useMemo(
    () => read(agentThread, { running: isAgentRunning, pending: pendingCommand, kind: pendingKind, cwd }, from),
    [read, agentThread, isAgentRunning, pendingCommand, pendingKind, cwd, from],
  );

  // Earlier requests fold once the view has moved on, so nothing changes under someone's eyes.
  const [folded, setFolded] = useState(count - 1);
  const { scroller, content, away, follow, hold } = useFollow({
    saved: scrollPosition,
    onSave: setScrollPosition,
    onSettled: () => setFolded(count - 1),
    from,
  });

  const { matches, find, stop } = useFindText({ scroller, content, hold });
  const [finding, setFinding] = useState<Finding | null>(null);
  const lastQuery = useRef("");
  useEffect(() => {
    const onSearch = (e: Event) => {
      const { sessionId: id, query } = (e as CustomEvent).detail;
      if (id !== sessionId) return;
      const selection = window.getSelection();
      const selected = content.current?.contains(selection?.anchorNode ?? null) ? String(selection).split("\n")[0] : "";
      // At once, or the first letter that follows would go to the box.
      flushSync(() => setFinding((was) => ({ query: query || selected || lastQuery.current, isGiven: !!query, round: (was?.round ?? 0) + 1 })));
    };
    window.addEventListener("tron:threadSearch", onSearch);
    return () => window.removeEventListener("tron:threadSearch", onSearch);
  }, [sessionId, content]);
  const onFind = (query: string, back?: boolean) => {
    lastQuery.current = query;
    return find(query, back);
  };
  const closeFind = () => {
    setFinding(null);
    stop();
    (document.activeElement as HTMLElement | null)?.blur();
    giveKeysBack();
  };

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
  const ask = useCallback<ThreadActions["ask"]>((prompt, along) => latest.current.onAsk(prompt, along), []);
  const [wholeThoughts, setWhole] = useState(() => localStorage.getItem(STORAGE_KEYS.WHOLE_THOUGHTS) === "true");
  const setWholeThoughts = useCallback((on: boolean) => {
    setWhole(on);
    localStorage.setItem(STORAGE_KEYS.WHOLE_THOUGHTS, String(on));
  }, []);
  const actions = useMemo(() => ({ sessionId, isSsh, put, ask, hold, wholeThoughts, setWholeThoughts }), [sessionId, isSsh, put, ask, hold, wholeThoughts, setWholeThoughts]);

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
                <ThreadSection key={section.key} section={section} last={from + i === count - 1} folds={from + i < Math.min(folded, count - 1)} />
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
        {finding && <FindBar key={finding.round} finding={finding} place="the conversation" matches={matches} onFind={onFind} onClose={closeFind} />}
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
