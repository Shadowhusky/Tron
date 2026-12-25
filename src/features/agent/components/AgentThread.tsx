import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { ArrowDown, SquarePen, X } from "lucide-react";
import { FindBar, type Finding } from "../../../components/ui/FindBar";
import { STORAGE_KEYS } from "../../../constants/storage";
import { useAgent } from "../../../contexts/AgentContext";
import { useLayout } from "../../../contexts/LayoutContext";
import { useMachines } from "../../../contexts/MachineContext";
import { useHandler } from "../../../hooks/useHandler";
import { giveKeysBack } from "../../../services/keys";
import { isOverSsh } from "../../../utils/machines";
import { whenIdle } from "../../../utils/whenIdle";
import type { AgentStep } from "../../../types";
import type { AssistantMode, Attachment } from "../assistant";
import { ThreadContext, type ThreadActions } from "../threadContext";
import { countSections, readThread, type Along, type Now, type Section } from "../threadModel";
import { useFindText } from "../useFindText";
import { useFollow } from "../useFollow";
import type { Theirs } from "../useTheirThread";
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
  /** The conversation of an agent in the terminal, in the place of the one with Tron's own. */
  theirs?: Theirs & Pick<Now, "running" | "pending">;
  /** Where there are two conversations: whose this is, and the way to the other one. */
  who?: ReactNode;
}

const LONGEST_ANNOUNCEMENT = 500;
/** So many requests fill the sheet when a conversation is loaded. This many more are added above them at a time. */
const FIRST = 4;
const MORE = 5;
/** After so many more rows it is looked whether the first ones can go. */
const RESTS = 30;
/** A queued request starts this soon after the one before it. */
const QUEUED = 1500;

function keepReading() {
  let before: Section[] = [];
  return (steps: AgentStep[], now: Now, from: number) => (before = readThread(steps, now, before, from));
}

/**
 * The first request that is drawn. A long conversation shows its end at once and the rest a moment later. The same goes
 * for the `added` ones, which were read later and stand above the others.
 */
function useFrom(count: number, added: number, whole: boolean) {
  const [drawn, setDrawn] = useState({ count: 0, added: 0, from: 0 });
  if (count !== drawn.count || added !== drawn.added) {
    const from = drawn.from + added - drawn.added;
    const loaded = !whole && count - added - (drawn.count - drawn.added) > FIRST;
    setDrawn({ count, added, from: loaded ? count - FIRST : Math.min(from, count) });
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

/** So far above the sheet the next piece is asked for already. */
const AHEAD = "1200px 0px 0px";

interface EarlierProps {
  /** What came last is there, and nothing of it out of sight. */
  isDrawn: boolean;
  hides: boolean;
  onNear?: () => Promise<void>;
}

/** Above the first request that has been read of a long conversation. What was said before comes by itself on the way up. */
function Earlier({ isDrawn, hides, onNear }: EarlierProps) {
  const line = useRef<HTMLParagraphElement>(null);
  const near = useHandler(() => onNear?.());
  const [had, setHad] = useState(false);
  if (onNear && !had) setHad(true);
  const isWaiting = !isDrawn || hides;
  useEffect(() => {
    if (!had || isWaiting) return;
    let isAsking = false;
    let isNear = false;
    const ask = async () => {
      if (isAsking || !isNear) return;
      isAsking = true;
      await near();
      isAsking = false;
      // What came may have been short, and then this is still near.
      requestAnimationFrame(() => requestAnimationFrame(ask));
    };
    const watch = new IntersectionObserver(([entry]) => {
      isNear = entry.isIntersecting;
      void ask();
    }, { root: line.current!.closest(".thread-scroll"), rootMargin: AHEAD });
    watch.observe(line.current!);
    return () => watch.disconnect();
  }, [had, isWaiting, near]);
  return had && <p ref={line} className="thread-earlier">{hides ? "\u00a0" : onNear || !isDrawn ? "Reading what was said before…" : "The conversation begins here."}</p>;
}

/** What the agent did in this session, one section for each request. */
export const AgentThread = (props: AgentThreadProps) => <Sheet key={`${props.sessionId} ${props.theirs?.key ?? ""}`} {...props} />;

const noPlace = () => {};
/** The room on either side of the buttons at the top. */
const BESIDE = 8;

function Sheet({ sessionId, onUse, onAsk, onNew, onClose, theirs, who }: AgentThreadProps) {
  const own = useAgent(sessionId);
  const { agentThread, isAgentRunning, pendingCommand, pendingKind, scrollPosition, setScrollPosition } = theirs
    ? { agentThread: theirs.steps, isAgentRunning: theirs.running, pendingCommand: theirs.pending, pendingKind: undefined, scrollPosition: undefined, setScrollPosition: noPlace }
    : own;
  const { added = 0, pieces = 0, onEarlier } = theirs ?? {};
  const { sessions } = useLayout();
  const { colour } = useMachines().machineOf(sessionId);
  const session = sessions.get(sessionId);
  const cwd = theirs?.cwd ?? session?.cwd;
  const isSsh = isOverSsh(session);

  const [read] = useState(keepReading);
  const count = useMemo(() => countSections(agentThread, isAgentRunning), [agentThread, isAgentRunning]);
  const from = useFrom(count, added, typeof scrollPosition === "number");
  const sections = useMemo(
    () => read(agentThread, { running: isAgentRunning, pending: pendingCommand, kind: pendingKind, cwd, added }, from),
    [read, agentThread, isAgentRunning, pendingCommand, pendingKind, cwd, added, from],
  );

  // Earlier requests fold once the view has moved on, so nothing changes under someone's eyes.
  const [folded, setFolded] = useState(count - 1);
  // The same goes for the first rows of one that goes on for hours.
  const [rested, setRested] = useState(0);
  const [hides, setHides] = useState(false);
  const { scroller, content, away, follow, hold } = useFollow({
    saved: scrollPosition,
    onSave: setScrollPosition,
    onSettled: () => {
      setFolded(count - added - 1);
      setRested(Math.floor((sections.at(-1)?.items.length ?? 0) / RESTS));
    },
    from: from - added,
    pieces,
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

  const asked = count - added;
  const shown = useRef(asked);
  const endedAt = useRef(0);
  useEffect(() => {
    if (!isAgentRunning) endedAt.current = Date.now();
  }, [isAgentRunning]);
  useEffect(() => {
    const queued = away && Date.now() - endedAt.current < QUEUED;
    if (asked > shown.current && !queued) follow();
    shown.current = asked;
  }, [asked, away, follow]);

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
  const agent = theirs?.agent;
  const actions = useMemo(() => ({ sessionId, isSsh, agent, put, ask, hold, wholeThoughts, setWholeThoughts }), [sessionId, isSsh, agent, put, ask, hold, wholeThoughts, setWholeThoughts]);

  // The headings leave room for the buttons beside them, whose names have different lengths.
  const tools = useRef<HTMLDivElement>(null);
  const isNamed = !!who;
  useLayoutEffect(() => {
    const el = tools.current!;
    const { style } = el.parentElement!;
    if (!isNamed) return;
    const watch = new ResizeObserver(() => style.setProperty("--tools", `${el.offsetWidth + 2 * BESIDE}px`));
    watch.observe(el);
    return () => {
      watch.disconnect();
      style.removeProperty("--tools");
    };
  }, [isNamed]);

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
          {theirs && <Earlier isDrawn={!from} hides={hides} onNear={onEarlier} />}
          <div ref={content}>
            {count === 0 ? (
              <ThreadEmpty />
            ) : (
              sections.map((section, i) => (
                <ThreadSection
                  key={section.key}
                  section={section}
                  last={from + i === count - 1}
                  folds={from + i < Math.min(folded + added, count - 1)}
                  rested={from + i === count - 1 ? rested : 0}
                  onHides={i ? undefined : setHides}
                />
              ))
            )}
          </div>
        </div>
        <div className="thread-tools" ref={tools}>
          {who}
          {count > 0 && !theirs && (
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
