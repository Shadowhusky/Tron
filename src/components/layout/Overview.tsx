import { memo, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { animate, motion, useMotionValue, usePresence, useReducedMotion, useTransform } from "framer-motion";
import { FileText, Globe, Search, X } from "lucide-react";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines, useSessionNames, useStatuses, type MachineGroup } from "../../contexts/MachineContext";
import type { Run } from "../../features/terminal/miniScreen";
import { giveKeysBack } from "../../services/keys";
import { readLastRows } from "../../services/terminalBuffer";
import { leaves } from "../../utils/machines";
import { springGentle } from "../../utils/motion";
import { SessionNote, SessionSpinner } from "./SessionState";

const ROWS = 28;
const REFRESH = 400;
const COLUMN = 290;

type Pane = ReturnType<typeof leaves>[number];

const Row = memo(function Row({ runs }: { runs: Run[] }) {
  return (
    <div>
      {runs.map((run, i) => (
        <span key={i} style={{ color: run.colour, fontWeight: run.bold ? 600 : undefined, opacity: run.dim ? 0.6 : undefined }}>{run.text}</span>
      ))}
    </div>
  );
});

function MiniScreen({ sessionId }: { sessionId: string }) {
  const [rows, setRows] = useState(() => readLastRows(sessionId, ROWS));
  useEffect(() => {
    let drawn = "";
    const timer = setInterval(() => {
      const next = readLastRows(sessionId, ROWS);
      const text = JSON.stringify(next);
      if (text === drawn) return;
      drawn = text;
      setRows(next);
    }, REFRESH);
    return () => clearInterval(timer);
  }, [sessionId]);
  return <pre aria-hidden><div>{rows.map((runs, i) => <Row key={i} runs={runs} />)}</div></pre>;
}

function Card({ pane, colour, onPick }: { pane: Pane; colour: string; onPick: (sessionId: string) => void }) {
  const { activeSessionId } = useLayout();
  const id = pane.sessionId;
  const name = useSessionNames().get(id);
  const waits = !!useStatuses().get(id)?.permission;
  const page = pane.contentType === "browser" ? pane.url : pane.contentType === "editor" ? pane.editorPath : undefined;
  return (
    <button
      type="button"
      className="mini sheet"
      data-line={colour}
      data-session={id}
      data-here={activeSessionId === id || undefined}
      data-waits={waits || undefined}
      onClick={() => onPick(id)}
    >
      <span className="mini-head">
        <b>{name}</b>
        <SessionNote sessionId={id} />
        <SessionSpinner sessionId={id} />
      </span>
      {page === undefined ? (
        <MiniScreen sessionId={id} />
      ) : (
        <span className="mini-page">
          {pane.contentType === "browser" ? <Globe /> : <FileText />}
          <small>{page.replace(/^https?:\/\//, "")}</small>
        </span>
      )}
    </button>
  );
}

function MachineCards({ group, columns, onPick }: { group: MachineGroup; columns: number; onPick: (sessionId: string) => void }) {
  const { machineOf } = useMachines();
  const panes = group.tabs.flatMap((tab) => leaves(tab.root));
  return (
    <section data-line={group.colour} aria-label={group.name} style={{ gridColumn: `span ${Math.min(panes.length, columns)}` }}>
      <h2><i className="dot" aria-hidden />{group.name}</h2>
      {panes.map((pane) => (
        <Card key={pane.sessionId} pane={pane} colour={pane.contentType ? group.colour : machineOf(pane.sessionId).colour} onPick={onPick} />
      ))}
    </section>
  );
}

/** The card in the direction of an arrow key: the closest one, counting a step sideways double. */
function neighbour(from: HTMLElement, cards: HTMLElement[], key: string): HTMLElement | undefined {
  const centre = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  const here = centre(from);
  const across = key === "ArrowLeft" || key === "ArrowRight";
  const sign = key === "ArrowLeft" || key === "ArrowUp" ? -1 : 1;
  let best: { el: HTMLElement; far: number } | undefined;
  for (const el of cards) {
    const { x, y } = centre(el);
    const along = (across ? x - here.x : y - here.y) * sign;
    const aside = Math.abs(across ? y - here.y : x - here.x);
    if (along < 8 || (across && aside > 8)) continue;
    const far = along + aside * 2;
    if (!best || far < best.far) best = { el, far };
  }
  return best?.el;
}

interface OverviewProps {
  onClose: () => void;
  onSearch: (query: string) => void;
}

/** Every session at once. The one on screen shrinks into its card, and the picked card grows back into the window. */
export function Overview({ onClose, onSearch }: OverviewProps) {
  const { activeSessionId, revealSession } = useLayout();
  const { groups } = useMachines();
  const still = useReducedMotion();
  const [present, remove] = usePresence();
  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [most, setMost] = useState(4);
  const count = groups.reduce((sum, g) => sum + g.tabs.reduce((n, tab) => n + leaves(tab.root).length, 0), 0);
  // A few sessions share the whole width, so they can be read.
  const columns = Math.min(most, Math.max(2, count));

  const open = useMotionValue(0);
  const near = useRef({ x: 0, y: 0, scale: 1 });
  const x = useTransform(open, (v) => near.current.x * (1 - v));
  const y = useTransform(open, (v) => near.current.y * (1 - v));
  const scale = useTransform(open, (v) => 1 + (near.current.scale - 1) * (1 - v));
  const opacity = useTransform(open, [0, 0.22], [0, 1]);
  const tools = useTransform(open, [0.6, 1], [0, 1]);

  useLayoutEffect(() => {
    const el = grid.current!;
    const measure = () => setMost(Math.max(2, Math.min(5, Math.floor(el.clientWidth / COLUMN))));
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const cards = () => [...root.current!.querySelectorAll<HTMLElement>("[data-session]")];

  /** Where the grid has to be for this card to fill the workspace. */
  const aim = (sessionId: string | null) => {
    const card = cards().find((el) => el.dataset.session === sessionId);
    const space = document.querySelector(".workspace")?.getBoundingClientRect();
    if (!card || !space || still) {
      near.current = { x: 0, y: 0, scale: 1 };
      return;
    }
    const bounds = grid.current!;
    const size = space.width / card.offsetWidth;
    const origin = bounds.offsetParent!.getBoundingClientRect();
    const scrolled = bounds.parentElement!.scrollTop;
    near.current = {
      x: space.left - origin.left - bounds.offsetLeft - card.offsetLeft * size,
      y: space.top - origin.top - bounds.offsetTop + scrolled - card.offsetTop * size,
      scale: size,
    };
  };

  const target = useRef(activeSessionId);
  useLayoutEffect(() => {
    if (present) {
      const card = cards().find((el) => el.dataset.session === target.current);
      card?.scrollIntoView({ block: "nearest" });
      card?.focus({ preventScroll: true });
    }
    aim(target.current);
    const page = root.current!;
    page.dataset.moving = "";
    const run = animate(open, present ? 1 : 0, still ? { duration: 0.15 } : springGentle);
    void run.then(() => (present ? delete page.dataset.moving : remove?.()));
    if (!present) giveKeysBack();
    return () => run.stop();
    // Only opening and closing move it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [present]);

  const pick = (sessionId: string) => {
    target.current = sessionId;
    revealSession(sessionId);
    onClose();
  };
  const latest = useRef(pick);
  useEffect(() => {
    latest.current = pick;
  });
  const onPick = useMemo(() => (sessionId: string) => latest.current(sessionId), []);

  // Wherever the focus is: what was open before may still be giving it back to the box.
  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    const dialog = (e.target as Element).closest?.("[role='dialog']");
    if (dialog && dialog !== root.current) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      return onClose();
    }
    if (e.key.startsWith("Arrow")) {
      e.preventDefault();
      const all = cards();
      const from = all.find((el) => el === document.activeElement);
      const next = from ? neighbour(from, all, e.key) : all[0];
      next?.focus({ preventScroll: true });
      next?.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" });
    } else if (e.key.length === 1 && e.key !== " " && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      onSearch(e.key);
    }
  });
  useEffect(() => {
    if (!present) return;
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [present]);

  return (
    <motion.div
      ref={root}
      className="overview"
      role="dialog"
      inert={!present}
      aria-label="Every session"
      data-testid="overview"
      style={{ opacity, pointerEvents: present ? "auto" : "none" }}
    >
      <motion.header className="drag-region" style={{ opacity: tools }}>
        <button type="button" className="icon-button" aria-label="Search" title="Search" onClick={() => onSearch("")}><Search /></button>
        <button type="button" className="icon-button" aria-label="Close" title="Close (Esc)" onClick={onClose}><X /></button>
      </motion.header>
      <div className="overview-scroll">
        <motion.div ref={grid} className="overview-grid" style={{ x, y, scale, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {groups.map((group) => <MachineCards key={group.key} group={group} columns={columns} onPick={onPick} />)}
        </motion.div>
      </div>
    </motion.div>
  );
}
