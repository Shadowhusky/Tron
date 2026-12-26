import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import { defaultRangeExtractor, useVirtualizer, type Range } from "@tanstack/react-virtual";
import { ChevronDown, X } from "lucide-react";
import type changes from "../../../../shared/changes.cjs";
import { Menu, MenuItem } from "../../../components/ui/Menu";
import { useAgent } from "../../../contexts/AgentContext";
import { useHandler } from "../../../hooks/useHandler";
import type { AgentStep } from "../../../types";
import { isTouchDevice } from "../../../utils/platform";
import { sayAmount } from "../madeText";
import { useReading } from "../reading";
import { lineKey, rowsOf, type LineRow, type Row } from "../rows";
import { chooseScope, editNote, mark, removeNote, useChanges, type Scope } from "../sheet";
import { ChangeRow, type RowActions } from "./ChangeRow";
import { fadesOut } from "../../../utils/glide";

interface ChangesSheetProps {
  sessionId: string;
  /** Reads again while it is on screen. */
  live: boolean;
  onClose: () => void;
  /** Lines were marked, so the box takes the comment. */
  onMarked: () => void;
  /** Puts a text in the box. */
  onUse: (text: string) => void;
}

/** Characters that take two columns, roughly. Only for guessing heights before a row is drawn. */
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/g;
const columnsOf = (text: string) => text.length + (text.match(WIDE)?.length ?? 0) + (text.match(/\t/g)?.length ?? 0);
const stepsOn = (row: Row | undefined) => row?.kind === "line" || row?.kind === "gap" || row?.kind === "ask";

function lastRequest(thread: AgentStep[]): string | undefined {
  for (let i = thread.length - 1; i >= 0; i--) {
    const id = thread[i].payload?.request;
    if (typeof id === "string") return id;
  }
  return undefined;
}

function sayWhy(why: changes.Why, scope: Scope): string {
  if (why === "missing") return "Git is not installed where this session runs, so the changes cannot be read.";
  if (why === "slow") return "This folder takes too long to read.";
  if (why === "big") return "There are too many changes to show.";
  if (why !== "gone") return "The changes could not be read.";
  if (scope.against === "request") return "What this request did is no longer known.";
  return scope.against === "main" ? "There is no main branch to compare with." : "This folder is not in a git repository.";
}

function sayNothing(scope: Scope, main: string | null | undefined): string {
  if (scope.against === "request") return "This request changed no files.";
  return scope.against === "main" ? `Nothing differs from ${main ?? "main"}.` : "Nothing has changed since the last commit.";
}

function ScopeMenu({ sessionId, scope, main, last }: { sessionId: string; scope: Scope; main: string | null | undefined; last?: string }) {
  const against = `Against ${main ?? "main"}`;
  const label = scope.against === "commit" ? "Not committed" : scope.against === "main" ? against : scope.id === last ? "Last request" : "Earlier request";
  return (
    <Menu
      label="What to compare"
      trigger={
        <button type="button" className="changes-scope" data-testid="changes-scope" title="What to compare">
          <span>{label}</span>
          <ChevronDown aria-hidden />
        </button>
      }
    >
      <MenuItem checked={scope.against === "commit"} onSelect={() => chooseScope(sessionId, { against: "commit" })}>Not committed</MenuItem>
      <MenuItem checked={scope.against === "request" && scope.id === last} disabled={!last} onSelect={() => chooseScope(sessionId, { against: "request", id: last })}>
        Last request
      </MenuItem>
      <MenuItem checked={scope.against === "main"} disabled={main === null} onSelect={() => chooseScope(sessionId, { against: "main" })}>{against}</MenuItem>
    </Menu>
  );
}

/** What changed, file by file, in the place of the conversation. Lines are marked here, and comments typed in the box. */
export function ChangesSheet({ sessionId, live, onClose, onMarked, onUse }: ChangesSheetProps) {
  const { scope, mark: marked, notes } = useChanges(sessionId);
  const { agentThread } = useAgent(sessionId);
  const last = useMemo(() => lastRequest(agentThread), [agentThread]);
  const read = useReading(sessionId, scope, live);
  const [closed, setClosed] = useState(() => new Set<string>());
  const [main, setMain] = useState<string | null>();
  if (read.reading && scope.against === "commit" && (read.reading.main ?? null) !== main) setMain(read.reading.main ?? null);

  const rows = useMemo(() => (read.reading ? rowsOf(read.reading.files, { closed, shown: read.shown, notes }) : []), [read.reading, closed, read.shown, notes]);
  const digits = useMemo(() => {
    const found = new Map<string, number>();
    for (const row of rows) if (row.kind === "file") found.set(row.path, row.digits);
    return found;
  }, [rows]);
  const heads = useMemo(() => rows.flatMap((row, i) => (row.kind === "file" ? [i] : [])), [rows]);
  const markedKeys = useMemo(() => new Set(marked?.keys), [marked]);
  const [here, setHere] = useState<string | null>(null);

  const scroller = useRef<HTMLDivElement>(null);
  const probe = useRef<HTMLSpanElement>(null);
  const [room, setRoom] = useState({ width: 0, ch: 7.5, inset: 22, line: 20, head: 34 });

  const estimate = useCallback(
    (row: Row) => {
      if (row.kind === "file") return room.head;
      if (row.kind === "gap" || row.kind === "ask") return 26;
      if (row.kind === "space") return 14;
      if (row.kind === "note") return 60;
      if (row.kind !== "line") return room.line + 6;
      const code = room.width - 2 * room.inset + 2 - ((digits.get(row.path) ?? 2) + 1) * room.ch - 20;
      return room.line * Math.max(1, Math.ceil(columnsOf(row.text) / Math.max(16, Math.floor(code / room.ch))));
    },
    [room, digits],
  );
  const stuck = useRef(-1);
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    getItemKey: useCallback((i: number) => rows[i].key, [rows]),
    estimateSize: (i) => estimate(rows[i]),
    overscan: 8,
    scrollPaddingStart: room.head,
    rangeExtractor: useCallback(
      (range: Range) => {
        let head = -1;
        for (const i of heads) {
          if (i > range.startIndex) break;
          head = i;
        }
        stuck.current = head;
        const shown = defaultRangeExtractor(range);
        return head < 0 || shown.includes(head) ? shown : [head, ...shown];
      },
      [heads],
    ),
  });

  // Rows wrap, so their heights change with the width.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const sign = probe.current?.getBoundingClientRect();
      const next = {
        width: element.clientWidth,
        ch: sign?.width ? sign.width / 10 : 7.5,
        inset: parseFloat(style.getPropertyValue("--inset")) || 22,
        line: sign?.height || 20,
        head: parseFloat(style.getPropertyValue("--row-head")) || 34,
      };
      setRoom((was) => (Object.entries(next).every(([key, value]) => was[key as keyof typeof was] === value) ? was : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    virtual.measure();
    scroller.current?.querySelectorAll("[data-index]").forEach((node) => virtual.measureElement(node));
  }, [room, virtual]);

  // Reading again keeps the line at the top where it was.
  const keep = useRef<{ key: string; offset: number } | null>(null);
  const onScroll = () => {
    const top = scroller.current?.scrollTop ?? 0;
    const first = virtual.getVirtualItems().find((item) => item.end > top + room.head && item.index !== stuck.current);
    keep.current = first ? { key: String(first.key), offset: first.start - top } : null;
  };
  useLayoutEffect(() => {
    const was = keep.current;
    const element = scroller.current;
    const at = was ? rows.findIndex((row) => row.key === was.key) : -1;
    if (!was || !element || at < 0) return;
    virtual.getVirtualItems();
    const start = virtual.measurementsCache[at]?.start;
    if (start !== undefined && Math.abs(start - was.offset - element.scrollTop) > 1) element.scrollTop = start - was.offset;
  }, [rows, virtual]);

  useEffect(() => {
    if (live && !isTouchDevice()) scroller.current?.focus({ preventScroll: true });
  }, [live]);

  const indexOf = (key: string | null) => (key ? rows.findIndex((row) => row.key === key) : -1);
  const anchor = useRef<string | null>(null);
  const markBetween = (from: number, to: number) => {
    const start = rows[from];
    const end = rows[to];
    if (start?.kind !== "line" || end?.kind !== "line" || start.path !== end.path) return;
    const lines = rows.slice(Math.min(from, to), Math.max(from, to) + 1).filter((row): row is LineRow => row.kind === "line" && row.path === start.path);
    mark(sessionId, { path: start.path, lines: lines.map(({ sign, was, is, text }) => ({ sign, was, is, text })), keys: lines.map((row) => row.key) });
  };
  /** A press on a line marks it, a press on the only marked line takes the mark away, and with Shift it marks up to there. */
  const press = (at: number, more: boolean): boolean => {
    const row = rows[at];
    if (row?.kind !== "line") return false;
    const from = indexOf(anchor.current);
    if (more && from >= 0 && rows[from]?.path === row.path) {
      markBetween(from, at);
      return true;
    }
    if (marked?.keys.length === 1 && marked.keys[0] === row.key) {
      mark(sessionId, null);
      return false;
    }
    anchor.current = row.key;
    markBetween(at, at);
    return true;
  };

  const dragging = useRef<{ from: number; to: number; moved: boolean; marks: boolean } | null>(null);
  const pointer = useRef("");
  const rowAt = (target: EventTarget | null) => {
    const element = target instanceof Element ? target.closest<HTMLElement>("[data-mark]") : null;
    return element ? Number(element.dataset.index) : -1;
  };
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    pointer.current = e.pointerType;
    const at = rowAt(e.target);
    if (e.button !== 0 || at < 0 || e.pointerType !== "mouse") return;
    e.preventDefault();
    setHere(rows[at].key);
    const marks = press(at, e.shiftKey);
    dragging.current = { from: indexOf(anchor.current), to: at, moved: false, marks };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragging.current;
    if (!drag || drag.from < 0) return;
    const at = rowAt(document.elementFromPoint(e.clientX, e.clientY));
    if (at < 0 || at === drag.to || rows[at]?.path !== rows[drag.from]?.path) return;
    drag.to = at;
    drag.moved = drag.marks = true;
    markBetween(drag.from, at);
  };
  const onPointerUp = () => {
    const drag = dragging.current;
    dragging.current = null;
    if (drag?.marks) onMarked();
  };
  // On a touch screen a drag scrolls, so a second press marks up to there.
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (pointer.current === "mouse") return;
    const at = rowAt(e.target);
    if (at < 0) return;
    const inside = markedKeys.has(rows[at].key);
    if (inside) return mark(sessionId, null);
    press(at, !!marked && marked.path === rows[at].path);
  };

  const go = (at: number) => {
    if (at < 0 || at >= rows.length) return;
    setHere(rows[at].key);
    virtual.scrollToIndex(at, { align: "auto" });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
    const top = virtual.getVirtualItems().find((item) => item.index !== stuck.current && item.end > (scroller.current?.scrollTop ?? 0) + room.head)?.index ?? 0;
    const at = indexOf(here) >= 0 ? indexOf(here) : -1;
    const step = (from: number, by: 1 | -1) => {
      for (let i = from + by; i >= 0 && i < rows.length; i += by) if (stepsOn(rows[i])) return i;
      return -1;
    };
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const by = e.key === "ArrowDown" ? 1 : -1;
      const next = at < 0 ? step(top - 1, 1) : step(at, by);
      if (next < 0) return;
      go(next);
      if (e.shiftKey && rows[next].kind === "line") {
        if (!marked && at >= 0) anchor.current = rows[at].key;
        press(next, true);
      }
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const from = at < 0 ? top : at;
      const own = [...heads].reverse().find((i) => i <= from) ?? -1;
      const head =
        e.key === "ArrowRight" ? heads.find((i) => i > from)
        : from > own && step(own, 1) !== from ? own
        : [...heads].reverse().find((i) => i < own);
      if (head === undefined) return;
      virtual.scrollToOffset(virtual.measurementsCache[head]?.start ?? 0);
      const first = step(head, 1);
      if (first >= 0 && rows[first].path === rows[head].path) setHere(rows[first].key);
    } else if (e.key === "Enter" && at >= 0) {
      e.preventDefault();
      const row = rows[at];
      if (row.kind === "gap") void read.open(row);
      else if (row.kind === "ask") void read.whole(row.path);
      else if (press(at, e.shiftKey)) onMarked();
    } else if (e.key === "Escape" && marked) {
      e.preventDefault();
      mark(sessionId, null);
    }
  };

  const fold = useHandler((path: string) => {
    const at = rows.findIndex((row) => row.kind === "file" && row.path === path);
    const top = scroller.current?.scrollTop ?? 0;
    const start = virtual.measurementsCache[at]?.start ?? top;
    keep.current = { key: `${path}\0file`, offset: Math.max(0, start - top) };
    setClosed((was) => {
      const next = new Set(was);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  });
  const open = useHandler((gap: Parameters<RowActions["open"]>[0]) => void read.open(gap));
  const whole = useHandler((path: string) => void read.whole(path));
  const edit = useHandler<Parameters<RowActions["edit"]>, void>((note) => {
    const keys = note.lines.map((line) => lineKey(note.path, line)).filter((key) => rows.some((row) => row.key === key));
    editNote(sessionId, note, keys);
    onUse(note.text);
  });
  const remove = useHandler((id: string) => removeNote(sessionId, id));
  const actions = useMemo<RowActions>(() => ({ fold, open, whole, edit, remove }), [fold, open, whole, edit, remove]);

  const message = read.why ? sayWhy(read.why, scope) : read.reading && !read.reading.files.length && !notes.length ? sayNothing(scope, main) : null;

  return (
    <section ref={fadesOut} className="changes" aria-label="Changes" data-testid="changes">
      <header className="changes-head">
        <ScopeMenu sessionId={sessionId} scope={scope} main={main} last={last} />
        {read.reading && <span className="change-count">{sayAmount(read.reading)}</span>}
        <button type="button" className="icon-button" data-testid="changes-close" aria-label="Close" title="Close" onClick={onClose}>
          <X />
        </button>
      </header>
      <div
        ref={scroller}
        className="changes-scroll"
        tabIndex={0}
        aria-label="Changed lines"
        onScroll={onScroll}
        onKeyDown={onKeyDown}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (dragging.current = null)}
        onClick={onClick}
      >
        <span ref={probe} className="change-probe" aria-hidden>
          0000000000
        </span>
        {message || (read.busy && !read.reading) ? (
          <p className="changes-empty" data-late={!message || undefined}>{message ?? "Reading the changes…"}</p>
        ) : (
          <div className="changes-rows" style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().map(({ key, index, start, size }) => {
              const row = rows[index];
              const next = index === stuck.current ? heads.find((i) => i > index) : undefined;
              const pushed = next === undefined ? 0 : Math.min(0, (virtual.measurementsCache[next]?.start ?? Infinity) - (virtual.scrollOffset ?? 0) - size);
              return (
                <ChangeRow
                  key={key}
                  row={row}
                  index={index}
                  top={index === stuck.current ? pushed : start}
                  stuck={index === stuck.current}
                  digits={digits.get(row.path) ?? 2}
                  marked={markedKeys.has(row.key)}
                  here={here === row.key}
                  measure={virtual.measureElement}
                  actions={actions}
                />
              );
            })}
          </div>
        )}
        {read.reading?.more && <p className="changes-more">There are more new files than are shown here.</p>}
      </div>
    </section>
  );
}
