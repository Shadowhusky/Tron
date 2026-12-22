import { useEffect, useEffectEvent, useRef, type RefObject } from "react";
import { hasCommandKey } from "../constants/hotkeys";
import type { BoxHandle } from "../features/box/Box";
import { useRunningCommand } from "../services/blocks";
import { useWait } from "../services/terminalBuffer";
import { isTouchDevice } from "../utils/platform";
import { useHandler } from "./useHandler";

const OVER = ":is([role=dialog], [role=menu]):not([inert])";
const FIELDS = "input, textarea, select, iframe, webview, [contenteditable=true]";
const OURS = ".box-fields :is(input, textarea), .xterm-helper-textarea";

/** Nothing lies over the panes, and nobody types in a field of something else. */
function free() {
  const at = document.activeElement;
  return !document.querySelector(OVER) && (!at?.matches(FIELDS) || at.matches(OURS));
}

interface PaneKeys {
  sessionId: string;
  active: boolean;
  root: RefObject<HTMLElement | null>;
  box: RefObject<BoxHandle | null>;
  /** The person works without the box. */
  boxOff: boolean;
  /** The box asks for a yes. */
  asking: boolean;
  /** The conversation lies over the terminal. */
  covered: boolean;
  /** The agent uses the terminal. */
  working: boolean;
  target: "input" | "terminal" | undefined;
  onTarget: (target: "input" | "terminal") => void;
}

/**
 * Who gets what is typed. The box has the keys, until somebody clicks into the terminal or a program there waits for
 * them. When that program ends, the box has them again.
 */
export function usePaneKeys({ sessionId, active, root, box, boxOff, asking, covered, working, target, onTarget }: PaneKeys) {
  const inTerminal = target === "terminal" || (boxOff && !asking);
  const wait = useWait(sessionId);
  const running = useRunningCommand(sessionId) !== null;
  /** The program has the keys only because it waits for them. */
  const lent = useRef(false);
  /** Somebody went to the box although a program waits, so it stays there. */
  const kept = useRef(false);

  const settle = useEffectEvent(() => {
    if (!active || isTouchDevice() || !free()) return;
    const terminal = inTerminal && !covered ? root.current?.querySelector<HTMLElement>(".xterm-helper-textarea") : null;
    if (terminal) terminal.focus({ preventScroll: true });
    else box.current?.focus();
  });
  useEffect(() => settle(), [active, asking]);

  const follow = useEffectEvent(() => {
    const at = document.activeElement;
    if (at === document.body || root.current?.contains(at)) settle();
  });
  useEffect(() => follow(), [inTerminal]);

  const lend = useEffectEvent(() => {
    // The agent answers for itself, except where only a person can.
    if (inTerminal || kept.current || covered || isTouchDevice() || (working && wait !== "secret") || box.current?.isFilled()) return false;
    onTarget("terminal");
    return (lent.current = true);
  });
  const takeBack = useEffectEvent(() => {
    const had = lent.current;
    if (had) onTarget("input");
    lent.current = kept.current = false;
    return had;
  });
  useEffect(() => {
    const moved = wait ? lend() : !running && takeBack();
    // The box has another field for a password, and that one needs the focus too.
    if (!moved) follow();
  }, [wait, running]);

  const wasOff = useRef(boxOff);
  const callBox = useEffectEvent(() => onTarget("input"));
  useEffect(() => {
    if (wasOff.current && !boxOff) callBox();
    wasOff.current = boxOff;
  }, [boxOff]);

  // A letter that nothing else wants is not lost: moving the focus while its key goes down brings it along.
  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    const letter = e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey;
    const pastes = e.key.toLowerCase() === "v" && !e.altKey && (hasCommandKey ? e.metaKey : e.ctrlKey);
    if ((letter || pastes) && !document.activeElement?.matches(FIELDS)) settle();
  });
  useEffect(() => {
    if (!active) return;
    const stop = new AbortController();
    window.addEventListener("keydown", (e) => onKeyDown(e), { capture: true, signal: stop.signal });
    window.addEventListener("tron:giveKeysBack", () => settle(), { signal: stop.signal });
    return () => stop.abort();
  }, [active]);

  return {
    /** The terminal has the keys. */
    inTerminal,
    onBoxFocus: useHandler(() => {
      lent.current = false;
      kept.current = !!wait;
      onTarget("input");
    }),
  };
}
