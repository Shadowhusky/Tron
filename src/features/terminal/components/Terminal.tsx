import { installLocalEcho } from "../localEcho";
import { noteSize } from "../../../services/terminalSize";
import { ask } from "../../../services/ask";
import { giveKeysBack, registerTypist } from "../../../services/keys";
import { canSendInput } from "../../../services/terminalLink";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { MotionValue } from "framer-motion";
import { Terminal as Xterm, type IBufferRange, type ILink } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { SerializeAddon } from "@xterm/addon-serialize";
import { useTheme } from "../../../contexts/ThemeContext";
import { useConfig } from "../../../contexts/ConfigContext";
import { matchesHotkey } from "../../../hooks/useHotkey";
import { IPC, terminalEchoChannel } from "../../../constants/ipc";
import { agentThere } from "../../../services/agentActivity";
import { readAgentTitle, recallSaid, takeSaid } from "../../../services/programSays";
import { readScreenBuffer, setAlternateBuffer } from "../../../services/terminalBuffer";
import { classifyTerminalOutput } from "../../../utils/terminalState";
import { detectResumableAgent, extractResumeFragments, buildResumeCommand } from "../../../utils/agentRecovery";
import type { ExternalAgentBrand } from "../../../utils/externalAgentStatus";
import { createBlockCapture, clearBlocks, forgetRunning, getBlocks, runningCommand, type Block } from "../../../services/blocks";
import { isElectronApp, isMacOS, isWindows, isTouchDevice, normalizePath } from "../../../utils/platform";
import { getRemoteConnection, isRemoteSession } from "../../../services/remote-bridge";
import { smartUnwrapSelection, joinHardWrappedLink } from "../../../utils/textUnwrap";
import {
  findLinks,
  buildLogicalLine,
  fileUrlToPath,
  trimPathEnd,
  type LinkMatch,
  type LogicalLine,
} from "../../../utils/terminalLinks";
import { createIntake, type Output } from "../intake";
import { createConfirmer, writeNow } from "../output";
import { INPUT_REPORT_RESET, stripInputReportEnables } from "../../../utils/terminalModes";
import { writeClipboardText } from "../../../utils/clipboard";
import { placesOf } from "../../../utils/droppedFiles";
import { typedPaths } from "../../../utils/shellPaths";
import { serializeWithinBudget, termSnapshotKey } from "../../../utils/termSnapshot";
import { applyCtrl } from "../ctrlKey";
import { registerReaders } from "../readers";
import { alignCells } from "../cells";
import { drawWithWebgl } from "../webgl";
import { createPictureGate } from "../pictures";
import { watchProgramStatus } from "../statusSignal";
import { createTypedLine } from "../typedLine";
import { watchCalls } from "../callSignal";
import { watchWaiting } from "../waitSignal";
import { drawNow, drawSelectionsOnly } from "../drawing";
import { keyboardComposes, macKey, readKeyboard } from "../macKeys";
import { asPaste } from "../../../utils/pasteToTerminal";
import { findColours, terminalColours } from "../theme";
import { keepCommandLines } from "../commandLines";
import { suitWindows } from "../windows";
import { TerminalFind, type Matches } from "./TerminalFind";
import "@xterm/xterm/css/xterm.css";

/** Shortcuts the window leaves alone while the terminal has the focus. */
const FOR_THE_PROGRAM = new Set(["stopAgent", "forceAgent", "forceCommand"]);

interface TerminalProps {
  sessionId: string;
  onActivity?: () => void;
  /** Called once when the user presses Enter in the terminal for the first time. */
  onFirstCommand?: () => void;
  isActive?: boolean;
  isAgentRunning?: boolean;
  stopAgent?: () => void;
  isReconnected?: boolean;
  /** Restored pane whose SSH/remote backend is unreachable — show its last snapshot. */
  isDisconnected?: boolean;
  /** Saved terminal history to write directly to xterm on mount (loaded sync tabs). */
  pendingHistory?: string;
  /** Called when user scrolls up/down — true = scrolled up from bottom */
  onScrolledUpChange?: (scrolledUp: boolean) => void;
  /** The command whose output somebody reads back in, while its own row is further up. */
  onReading?: (command: Block | null) => void;
  /** When true, touch events are handled by the native text overlay instead of scrolling. */
  selectionMode?: boolean;
  /** Its shell runs on Windows. */
  onWindows?: boolean;
  /** How much of its bottom the box and the keyboard hide. It slides up to keep the last line in view. */
  covered: MotionValue<number>;
}

/** `at` counts everything the shell has printed up to the end of `data`. An older Tron does not send it. */
type IncomingData = Output & { id: string };

// Sessions that already ran (or skipped) the AI-CLI auto-resume check this
// app run. Guards against Terminal remounts (split layout changes, StrictMode)
// re-triggering a resume against an already-running CLI.
const attemptedAgentResume = new Set<string>();

/** Rows drawn while the pane was out of sight can be stale. */
const repaint = (term: Xterm | null) => {
  try {
    term?.refresh(0, Math.max(0, term.rows - 1));
  } catch { /* non-critical */ }
};

const Terminal = ({ sessionId, onActivity, onFirstCommand, covered, isActive, isAgentRunning = false, stopAgent, isReconnected, isDisconnected, pendingHistory, onScrolledUpChange, onReading, selectionMode, onWindows = false }: TerminalProps) => {
  const terminalRef = useRef<HTMLDivElement>(null);

  const xtermRef = useRef<Xterm | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const { resolvedTheme } = useTheme();
  const { hotkeys } = useConfig();

  const [finding, setFinding] = useState<{ query: string; round: number } | null>(null);
  const isFinding = finding !== null;
  const [matches, setMatches] = useState<Matches | null>(null);
  /** What was looked for last, and what had the focus before. */
  const lastQuery = useRef("");

  // Loading overlay — for web mode reconnected/restored sessions to mask
  // flicker from history replay / TUI redraw. Electron restores instantly.
  const showLoadingOverlay = (!!isReconnected || !!pendingHistory) && !!isActive && !isElectronApp();
  const [loading, setLoading] = useState(showLoadingOverlay);
  useEffect(() => {
    if (!showLoadingOverlay) return;
    const timer = setTimeout(() => setLoading(false), 700);
    return () => clearTimeout(timer);
  }, [sessionId]);

  // Ref for onScrolledUpChange to avoid re-creating the main effect
  const onScrolledUpChangeRef = useRef(onScrolledUpChange);
  useEffect(() => { onScrolledUpChangeRef.current = onScrolledUpChange; }, [onScrolledUpChange]);
  const onReadingRef = useRef(onReading);
  useEffect(() => { onReadingRef.current = onReading; }, [onReading]);

  // Known at the start for a session that comes back, and otherwise once its shell has said where it is
  const onWindowsRef = useRef(onWindows);
  useEffect(() => {
    if (onWindows && !onWindowsRef.current && xtermRef.current) suitWindows(xtermRef.current, sessionId);
    onWindowsRef.current = onWindows;
  }, [onWindows, sessionId]);

  // Refs for selection mode (touch-to-select) — accessed inside stable closures
  const selectionModeRef = useRef(selectionMode);
  useEffect(() => { selectionModeRef.current = selectionMode; }, [selectionMode]);

  // Refs for values accessed inside stable closures
  const isAgentRunningRef = useRef(isAgentRunning);
  useEffect(() => { isAgentRunningRef.current = isAgentRunning; }, [isAgentRunning]);
  const stopAgentRef = useRef(stopAgent);
  const isActiveRef = useRef(isActive);
  useEffect(() => { isActiveRef.current = isActive; }, [isActive]);
  useEffect(() => { stopAgentRef.current = stopAgent; }, [stopAgent]);
  const hotkeysRef = useRef(hotkeys);
  useEffect(() => { hotkeysRef.current = hotkeys; }, [hotkeys]);
  // Suppress outgoing onData → PTY writes during reconnect to prevent DSR
  // response corruption (xterm responds to stale cursor-position requests)
  const suppressOutgoingRef = useRef(false);

  /**
   * Strip alternate-buffer sections and cursor-positioning artifacts from PTY
   * history before replay. TUI programs use the alternate screen buffer via
   * ESC[?1049h (enter) / ESC[?1049l (leave). Content inside is all cursor-
   * positioned and produces garbled output when replayed. We also strip cursor
   * save/restore, absolute positioning, and screen clear sequences that TUI
   * programs emit in the normal buffer during setup/teardown.
   */
  const stripAltBuffer = useCallback((history: string): string => {
    const enterRe = /\x1b\[\?(?:1049|1047|47)h/;
    const leaveRe = /\x1b\[\?(?:1049|1047|47)l/;
    let result = "";
    let remaining = history;
    let inAlt = false;
    while (remaining.length > 0) {
      if (!inAlt) {
        const m = enterRe.exec(remaining);
        if (m) {
          result += remaining.slice(0, m.index);
          remaining = remaining.slice(m.index + m[0].length);
          inAlt = true;
        } else {
          result += remaining;
          break;
        }
      } else {
        const m = leaveRe.exec(remaining);
        if (m) {
          remaining = remaining.slice(m.index + m[0].length);
          inAlt = false;
        } else {
          break;
        }
      }
    }
    // The console of Windows places nearly everything it prints this way.
    if (onWindowsRef.current) return result;
    // Strip cursor save/restore (ESC7/ESC8, ESC[s/ESC[u) and absolute cursor
    // positioning (ESC[H, ESC[<row>;<col>H/f) that TUI programs emit during
    // setup/teardown in the normal buffer.
    // Also strip screen clear (ESC[2J), erase to end of screen (ESC[J/ESC[0J),
    // and scroll region setup (ESC[<t>;<b>r) — all relics of TUI initialization.
    // eslint-disable-next-line no-control-regex
    result = result.replace(/\x1b[78]|\x1b\[[su]|\x1b\[\d*;\d*[Hf]|\x1b\[\d*[HJr]|\x1b\[\?(?:25|12)[hl]|\x1b\[\?2004[hl]/g, "");
    return result;
  }, []);

  // ---- Main effect: create terminal (once per sessionId) ----
  useEffect(() => {
    if (!terminalRef.current) return;
    const el = terminalRef.current;

    const reconnecting = !!isReconnected;

    const isTouch = isTouchDevice();

    const term = new Xterm({
      cursorBlink: true,
      cursorStyle: "bar",
      cursorWidth: 2,
      // One caret on screen: it is in the box while you type there.
      cursorInactiveStyle: "none",
      fontFamily: '"Tron Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.06,
      ...terminalColours(resolvedTheme),
      allowProposedApi: true,
      smoothScrollDuration: 0,
      // Large scrollback prevents "scroll to top" during fast output: when the
      // user scrolls up and the buffer is full, each new line trims one from
      // the top and decrements ydisp. With only 1000 lines, ydisp reaches 0
      // in seconds of fast output, snapping the viewport to the top.
      scrollback: isTouch ? 5000 : 10000,
      // Exit-status ticks for shell-integrated commands, drawn by the scrollbar.
      overviewRuler: { width: 14 },
      // macOS Option key → Meta so Alt+Arrow sends proper escape sequences
      ...(isMacOS() ? { macOptionIsMeta: true } : {}),
    });

    if (onWindowsRef.current) suitWindows(term, sessionId);

    const fitAddon = new FitAddon();

    const searchAddon = new SearchAddon();
    const unicodeAddon = new Unicode11Addon();
    const serializeAddon = new SerializeAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.loadAddon(unicodeAddon);
    term.loadAddon(serializeAddon);
    term.unicode.activeVersion = "11";
    searchAddonRef.current = searchAddon;
    searchAddon.onDidChangeResults(({ resultIndex, resultCount }) => setMatches({ at: resultIndex + 1, of: resultCount }));

    const shellEscapedPathCharRe = new RegExp("\\\\([\"'\\\\(){}\\[\\]\\s!#$&*;<>?`|])", "g");
    const unescapeShellPath = (p: string): string => {
      if (/^[A-Z]:\\/i.test(p)) return p;
      return p.replace(shellEscapedPathCharRe, "$1");
    };

    const listDir = (dirPath: string) =>
      window.electron?.ipcRenderer?.invoke?.("file.listDir", {
        dirPath,
        sessionId,
      });

    const statPath = async (resolvedPath: string): Promise<{
      exists: boolean;
      isDirectory: boolean;
      isFile: boolean;
    }> => {
      const parentDir = resolvedPath.replace(/[/\\][^/\\]+$/, "") || "/";
      const fileName = resolvedPath.split(/[/\\]/).pop() || "";
      const dirResult = await listDir(parentDir);
      if (dirResult?.success && dirResult.contents) {
        const found = dirResult.contents.some((entry: { name: string }) => entry.name === fileName);
        if (found) {
          const selfDir = await listDir(resolvedPath);
          const isDirectory = selfDir?.success ?? false;
          return { exists: true, isDirectory, isFile: !isDirectory };
        }
      }
      const selfDir = await listDir(resolvedPath);
      if (selfDir?.success) return { exists: true, isDirectory: true, isFile: false };
      return { exists: false, isDirectory: false, isFile: false };
    };

    const resolveCandidatePath = async (candidate: string): Promise<{
      displayPath: string;
      resolvedPath: string;
      isDirectory: boolean;
      isFile: boolean;
    } | null> => {
      const cleaned = unescapeShellPath(trimPathEnd(candidate.trim()));
      if (!cleaned) return null;

      // If the captured text clearly names a file (last segment has an
      // extension), we must not fall back to a parent directory when the
      // exact file doesn't exist — otherwise a stale "src/foo.tsx" click
      // would navigate to "src/" or worse, "/Users".
      const originalLastSegment = cleaned.split(/[/\\]/).pop() || "";
      const originalHasExtension = /\.\w+$/.test(originalLastSegment);

      const attempts: string[] = [];
      let current = cleaned;
      while (current.length > 0) {
        attempts.push(current);
        const next = trimPathEnd(current.replace(/\s+\S+$/, "").trim());
        if (!next || next === current || !next.includes("/")) break;
        current = next;
      }
      // Diff headers print "a/src/x.ts" / "b/src/x.ts".
      if (/^[ab]\//.test(cleaned)) attempts.push(cleaned.slice(2));

      for (const attempt of attempts) {
        let resolved = attempt;
        const isRelative = !resolved.startsWith("/") && !/^[A-Z]:[\\/]/i.test(resolved);
        if (isRelative) {
          try {
            const cwd = await window.electron?.ipcRenderer?.getCwd?.(sessionId);
            if (cwd && resolved.startsWith("~/")) {
              // No home-dir IPC (and SSH homes are remote): infer it from the
              // cwd, the inverse of abbreviateHome().
              const home = /^(\/Users\/[^/]+|\/home\/[^/]+|\/root)(?=\/|$)/.exec(cwd)?.[1];
              if (home) resolved = home + resolved.slice(1);
            } else if (cwd) {
              resolved = normalizePath(cwd.replace(/\/+$/, "") + "/" + resolved);
            }
          } catch { /* use as-is */ }
        }
        try {
          const stat = await statPath(resolved);
          if (stat.exists) {
            // Guard against directory-ancestor fallback when the user clicked
            // a file-like reference (e.g. "/Users/me/foo/bar.tsx" with junk
            // after it).
            if (originalHasExtension && stat.isDirectory) {
              const attemptLastSegment = attempt.split(/[/\\]/).pop() || "";
              if (!/\.\w+$/.test(attemptLastSegment)) continue;
            }
            return {
              displayPath: attempt,
              resolvedPath: resolved,
              isDirectory: stat.isDirectory,
              isFile: stat.isFile,
            };
          }
        } catch { /* try a shorter candidate */ }
      }
      return null;
    };

    const activateFilePath = async (filePath: string, event?: MouseEvent, line?: number, col?: number) => {
      const resolvedCandidate = await resolveCandidatePath(filePath);
      if (!resolvedCandidate) {
        window.dispatchEvent(new CustomEvent("tron:toast", {
          detail: { message: `File not found: ${filePath}` },
        }));
        return;
      }

      const { displayPath, resolvedPath, isDirectory } = resolvedCandidate;

      // Dispatch event to show file popover at click position
      window.dispatchEvent(new CustomEvent("tron:fileClicked", {
        detail: {
          filePath: resolvedPath,
          displayPath,
          x: event?.clientX ?? 0,
          y: event?.clientY ?? 0,
          isDirectory,
          sourceSessionId: sessionId,
          line,
          col,
        },
      }));
    };

    const activateLink = (link: LinkMatch, event: MouseEvent) => {
      if (link.kind === "url" && link.url) {
        window.dispatchEvent(new CustomEvent("tron:linkClicked", {
          detail: { url: link.url, x: event.clientX, y: event.clientY, sessionId },
        }));
      } else if (link.path) {
        activateFilePath(link.path, event, link.line, link.col);
      }
    };

    // OSC 8 hyperlinks (ls --hyperlink, gcc, delta, CLIs that emit them).
    // Only http(s) and file:// are honoured — arbitrary schemes from program
    // output are never opened.
    term.options.linkHandler = {
      allowNonHttpProtocols: true,
      activate(event, uri) {
        const target = uri.trim();
        if (/^https?:\/\//i.test(target)) {
          window.dispatchEvent(new CustomEvent("tron:linkClicked", {
            detail: { url: target, x: event.clientX, y: event.clientY, sessionId },
          }));
        } else if (/^file:/i.test(target)) {
          const filePath = fileUrlToPath(target);
          if (filePath) activateFilePath(filePath, event);
        }
      },
    };

    // One provider for URLs and paths (src/utils/terminalLinks.ts). Offsets are
    // mapped through buffer cells so wide CJK/emoji chars don't shift ranges.
    term.registerLinkProvider({
      provideLinks(lineNumber, callback) {
        const buf = term.buffer.active;
        const y = lineNumber - 1;
        const nullCell = buf.getNullCell();
        const rowCells = (r: number) => {
          const line = buf.getLine(r);
          const cells: { chars: string; width: number }[] = [];
          if (!line) return cells;
          for (let x = 0; x < line.length; x++) {
            const cell = line.getCell(x, nullCell);
            if (!cell) break;
            cells.push({ chars: cell.getChars(), width: cell.getWidth() });
          }
          return cells;
        };
        const rowCache = new Map<number, LogicalLine>();
        const physicalRow = (r: number) => {
          let row = rowCache.get(r);
          if (!row) {
            row = buildLogicalLine([rowCells(r)]);
            rowCache.set(r, row);
          }
          return row;
        };

        const links: ILink[] = [];
        const toLink = (match: LinkMatch, range: IBufferRange): ILink => ({
          range,
          text: match.text,
          activate(event) { activateLink(match, event); },
        });

        // Soft-wrapped logical line (xterm's own wraps, isWrapped=true).
        let first = y;
        while (first > 0 && y - first < 20 && buf.getLine(first)?.isWrapped) first--;
        let last = y;
        while (last + 1 < buf.length && last - y < 20 && buf.getLine(last + 1)?.isWrapped) last++;
        const rows: { chars: string; width: number }[][] = [];
        for (let r = first; r <= last; r++) rows.push(rowCells(r));
        const logical = buildLogicalLine(rows);
        for (const match of findLinks(logical.text)) {
          const range = logical.rangeFor(match.start, match.end);
          const startY = first + range.start.row + 1;
          const endY = first + range.end.row + 1;
          if (lineNumber < startY || lineNumber > endY) continue;
          links.push(toLink(match, {
            start: { x: range.start.x, y: startY },
            end: { x: range.end.x, y: endY },
          }));
        }

        // Hard-wrapped links: TUIs (Claude Code's ink renderer) write real
        // newlines at their render width, so a long URL/path is split across
        // rows xterm doesn't know are joined. Scan a small window of physical
        // rows above the queried one for a link that continues onto it.
        for (let o = Math.max(0, y - 5); o <= y; o++) {
          if (!/[/\\]/.test(physicalRow(o).text)) continue;
          const windowRows: string[] = [];
          for (let r = o; r < Math.min(buf.length, o + 6); r++) windowRows.push(physicalRow(r).text);
          const joined = joinHardWrappedLink(windowRows, term.cols);
          if (!joined) continue;
          const endRow = o + joined.rowSpan - 1;
          if (y > endRow) continue;
          const start = physicalRow(o).rangeFor(joined.startCol, joined.startCol + 1).start;
          const end = physicalRow(endRow).rangeFor(joined.endColLast - 1, joined.endColLast).end;
          links.push(toLink(joined.link, {
            start: { x: start.x, y: o + 1 },
            end: { x: end.x, y: endRow + 1 },
          }));
        }

        // xterm shows one link per cell: keep the longest of overlapping spans
        // (a hard-wrapped link beats its single-row fragment).
        const cellIndex = (p: { x: number; y: number }) => p.y * 100_000 + p.x;
        const span = (l: ILink) => cellIndex(l.range.end) - cellIndex(l.range.start);
        const kept: ILink[] = [];
        for (const link of links.sort((a, b) => span(b) - span(a))) {
          const s0 = cellIndex(link.range.start);
          const e0 = cellIndex(link.range.end);
          if (kept.some((k) => s0 <= cellIndex(k.range.end) && e0 >= cellIndex(k.range.start))) continue;
          kept.push(link);
        }
        callback(kept.length > 0 ? kept : undefined);
      },
    });

    term.open(el);
    const stopAligning = alignCells(term);
    drawSelectionsOnly(term);
    const stopWebgl = drawWithWebgl(term, el);
    const echo = !isElectronApp() || isRemoteSession(sessionId) ? installLocalEcho(term) : undefined;
    const resetEcho = (event: Event) => {
      if ((event as CustomEvent).detail === sessionId) echo?.suspend();
    };
    window.addEventListener("tron:externalWrite",resetEcho);

    // Mouse/focus report-mode hygiene. A full-screen TUI (vim, htop, lazygit,
    // fullscreen agent CLIs) runs in the alternate buffer and enables mouse
    // tracking there; if it exits or is killed without disabling it, the mode
    // lingers and every mouse move over the now-shell terminal injects an SGR
    // report (`<35;78;35M`) onto the command line. When xterm switches back to
    // the normal buffer (TUI exit) we force those modes off. This is written to
    // xterm only (updates its mode state so it stops emitting) — nothing is
    // sent to the PTY. Universal: works local, SSH, and web/remote (unlike the
    // shell-integration block markers, which only local shells print).
    const disposableBufferChange = term.buffer.onBufferChange(({ type }) => {
      setAlternateBuffer(sessionId, type === "alternate");
      if (type === "normal") term.write(INPUT_REPORT_RESET);
    });

    xtermRef.current = term;
    fitAddonRef.current = fitAddon;

    // On mobile, disable ALL native touch panning on xterm elements.
    // CSS @media(pointer:coarse) sets touch-action:none !important,
    // but xterm may recreate elements — belt-and-suspenders via JS too.
    // Also prevent page-level scroll (SPA should never scroll the page).
    if (isTouch) {
      for (const sel of [".xterm-screen", ".xterm-viewport"]) {
        const node = el.querySelector(sel) as HTMLElement | null;
        if (node) node.style.setProperty("touch-action", "none", "important");
      }
    }


    // Shell-integrated blocks (Warp pattern #1). Tron's shell integration
    // (zsh, bash, fish, PowerShell) emits OSC 1337 markers around every command:
    //   ESC ] 1337 ; TronBlockStart ; <pid> ; <id> ; <urlenc cmd> BEL
    //   ESC ] 1337 ; TronBlockEnd   ; <pid> ; <id> ; <exit> ; <urlenc cwd> BEL
    // xterm's parser strips the OSC sequence so it never renders as text.
    // The handler returns true to claim ownership; false would let xterm's
    // default OSC handling (none for 1337) print it.
    const commands = keepCommandLines(term, sessionId);
    const typedLine = createTypedLine();
    let marked = false;
    let onPrompt: (() => void) | undefined;
    let onTaken: (() => void) | undefined;
    let started: Promise<unknown> | undefined;
    const shellTells = () => marked && runningCommand(sessionId) === null;
    let promptAt = 0;
    let isOldShell = false;
    /** A shell says after its prompt that it takes several lines in one piece. On a busy computer that takes a moment, and an old one never says it. */
    const pasteMode = async () => {
      while (!term.modes.bracketedPasteMode && !isOldShell && shellTells()) {
        if (Date.now() - promptAt > 600) isOldShell = true;
        else await new Promise((done) => setTimeout(done, 25));
      }
      if (term.modes.bracketedPasteMode) isOldShell = false;
      return term.modes.bracketedPasteMode;
    };
    const paste = async (text: string) => {
      const inOnePiece = /[\r\n]/.test(text) ? await pasteMode() : term.modes.bracketedPasteMode;
      const atShell = !inOnePiece && term.buffer.active.type === "normal" && runningCommand(sessionId) === null;
      // Without its last line break the text waits for a Return, as it does where it comes in one piece.
      const wanted = atShell ? text.replace(/[\r\n]+$/, "") : text;
      const lines = wanted.split(/\r\n?|\n/).length;
      if (atShell && lines > 1 && !(await ask(`Paste ${lines} lines?`, "This shell runs each line as soon as it arrives.", "Paste"))) return;
      term.input(asPaste(wanted, inOnePiece));
    };
    const captureBlocks = createBlockCapture(sessionId);
    term.parser.registerOscHandler(1337, (data: string) => {
      try {
        if (data.startsWith("TronBranch;")) {
          const branch = decodeURIComponent(data.slice("TronBranch;".length));
          window.dispatchEvent(new CustomEvent("tron:branch", { detail: { sessionId, branch } }));
          return true;
        }
        if (data === "TronPrompt" || data.startsWith("TronBlockStart;")) {
          marked = true;
          promptAt = Date.now();
          typedLine.taken();
          onTaken?.();
        }
        if (data === "TronPrompt") {
          onPrompt?.();
          return false;
        }
        if (data.startsWith("TronBlockStart;")) {
          echo?.suspend();
          const parts = data.split(";");
          // [TronBlockStart, pid, id, urlencCmd, ...]
          if (parts.length >= 4) commands.begin(`${parts[1]}-${parts[2]}`);
          return true;
        }
        if (data.startsWith("TronBlockEnd;")) {
          const parts = data.split(";");
          // [TronBlockEnd, pid, id, exit_code, urlencCwd, ...]
          if (parts.length >= 5) {
            commands.finish(`${parts[1]}-${parts[2]}`, parseInt(parts[3], 10));
          }
          // A command just finished and the shell prompt is back — clear any
          // mouse/focus report modes the command left enabled (covers
          // normal-buffer TUIs that never triggered onBufferChange). Only in
          // the normal buffer; never interrupt a still-running alt-buffer TUI.
          if (term.buffer.active.type === "normal") term.write(INPUT_REPORT_RESET);
          return true;
        }
      } catch {
        /* never let a malformed marker break terminal rendering */
      }
      return false;
    });

    const unregisterReaders = registerReaders(sessionId, term);

    // Smart copy — capture-phase listener runs BEFORE xterm's own copy handler
    // (its textarea is a descendant), replacing the raw-grid clipboard payload
    // with the unwrapped logical text. The copy event is the one choke point
    // hit by every trigger: Cmd+C, the Electron editMenu accelerator
    // (webContents.copy()), and the browser's Edit menu in web mode.
    const onCopy = (e: ClipboardEvent) => {
      if (!term.hasSelection() || !e.clipboardData) return;
      e.preventDefault();
      e.stopPropagation();
      e.clipboardData.setData(
        "text/plain",
        smartUnwrapSelection(term.getSelection(), term.cols),
      );
    };
    el.addEventListener("copy", onCopy, true);

    const confirmDrawn = createConfirmer((at) => window.electron?.ipcRenderer?.send(IPC.TERMINAL_DRAWN, { id: sessionId, at }));
    const pictures = createPictureGate(term);
    const programStatus = watchProgramStatus(term, sessionId);
    const waiting = watchWaiting(term, sessionId);
    const stopCalls = watchCalls(term, sessionId);
    const receive = (data: string, at?: number) => {
      captureBlocks(data);
      pictures.write(data, () => writeNow(term, data, () => confirmDrawn(at)));
    };
    /** The kernel tells a program only about a size that is new. */
    const redrawProgram = (before = () => {}) => {
      const { cols, rows } = term;
      window.electron?.ipcRenderer?.send(IPC.TERMINAL_RESIZE, { id: sessionId, cols: cols - 1, rows });
      setTimeout(() => {
        before();
        window.electron?.ipcRenderer?.send(IPC.TERMINAL_RESIZE, { id: sessionId, cols, rows });
      }, 50);
    };
    /** Goes on with the program in front, and with what it has said last. Call it when both may have been missed. */
    const recall = (note: string | null) =>
      term.write("", () => {
        recallSaid(sessionId, note);
        if (runningCommand(sessionId) !== null) waiting.goesOn();
      });
    const askAgain = async () => {
      const history = await window.electron?.ipcRenderer?.getHistory(sessionId).catch(() => null);
      if (history != null && mounted) recall(takeSaid(history).note);
    };
    const intake = createIntake(
      receive,
      (at) => window.electron!.ipcRenderer.invoke(IPC.TERMINAL_GET_MISSED, { sessionId, at }) as Promise<{ data: string; at: number } | null>,
      () => {
        if (term.buffer.active.type === "normal" && !agentThere(sessionId)) receive("\r\n\x1b[2m[Some output is missing here]\x1b[0m\r\n");
        redrawProgram();
        void askAgain();
      },
    );
    const onMissing = (e: Event) => {
      if ((e as CustomEvent).detail.connection === getRemoteConnection(sessionId)) void intake.fill();
    };
    window.addEventListener("tron:outputMissing", onMissing);

    // Local-only fit (adjusts xterm cols/rows to container — no IPC to backend).
    // We must NOT send resize IPC before history is restored, because resizing
    // the PTY causes the shell to re-render its prompt, which appends a duplicate
    // prompt to the backend history buffer.
    try { fitAddon.fit(); } catch (e) { console.warn("Initial fit failed", e); }

    // Guard against double image paste (capture listener + xterm internal handler)
    let lastImagePasteTime = 0;
    const pastedTwice = () => {
      const now = Date.now();
      if (now - lastImagePasteTime < 1000) return true;
      lastImagePasteTime = now;
      return false;
    };

    const typeFiles = async (files: (Blob | File)[]) => {
      const { paths, tooLarge } = await placesOf(files);
      if (tooLarge) window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message: "Files over 25 MB are left out." } }));
      const text = typedPaths(paths);
      if (text) window.electron?.ipcRenderer?.send(IPC.TERMINAL_WRITE, { id: sessionId, data: text });
    };

    // Custom key handling — intercept configurable hotkeys before xterm
    term.attachCustomKeyEventHandler((e) => {
      const keys = hotkeysRef.current;
      if (e.type === "keydown" && matchesHotkey(e, keys.clearTerminal)) {
        term.clear();
        window.electron?.ipcRenderer?.invoke?.(IPC.TERMINAL_CLEAR_HISTORY, sessionId)?.catch?.(() => {});
        return false;
      }
      if (Object.keys(keys).some((id) => !FOR_THE_PROGRAM.has(id) && matchesHotkey(e, keys[id]))) return false;
      // Escape — close search if open
      if (e.type === "keydown" && e.key === "Escape") {
        window.dispatchEvent(new CustomEvent("tron:terminalSearchClose", { detail: { sessionId } }));
      }
      // Alt+Left/Right → send ESC b / ESC f for word navigation.
      // xterm.js with macOptionIsMeta sends raw CSI modifier sequences that
      // many shells don't bind by default, producing ";3D"/";3C" garbage.
      // ESC b/f are universally recognized in emacs line-editing mode.
      // Write directly to PTY (bypass xterm's input processing) to avoid
      // any interaction with macOptionIsMeta or other key transformations.
      if (e.type === "keydown" && e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          const seq = e.key === "ArrowLeft" ? "\x1bb" : "\x1bf";
          if (window.electron) {
            window.electron.ipcRenderer.send(IPC.TERMINAL_WRITE, { id: sessionId, data: seq });
          }
          return false;
        }
      }
      // Claude Code and Codex begin a new line at ⌥⏎. People press ⇧⏎, which a terminal does not tell from Return.
      if (e.type === "keydown" && e.key === "Enter" && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && readAgentTitle(sessionId)) {
        e.preventDefault();
        term.input("\x1b\r");
        return false;
      }
      if (e.type === "keydown" && isMacOS()) {
        const types = macKey(e, { fullScreen: term.buffer.active.type === "alternate", composes: keyboardComposes() });
        if (types) {
          e.preventDefault();
          term.input(types);
        }
        if (types !== null) return false;
      }
      // Explicit copy: Cmd+C (mac) / Ctrl+Shift+C (win/linux). REQUIRED for
      // web/remote mode — an xterm selection is not a DOM selection, so the
      // browser fires NO `copy` event on Cmd+C and there is nothing for the
      // copy-event handler to intercept (in Electron the Edit-menu accelerator
      // calls webContents.copy() which does fire one, masking the gap locally).
      // Copying here, inside the real keydown gesture, makes the execCommand
      // fallback work even in insecure contexts (http://<lan-ip>) where
      // navigator.clipboard is undefined. Plain Ctrl+C (no shift) stays SIGINT,
      // except on Windows, where it copies what is selected and only then stops.
      const plainCopies = isWindows() && !e.shiftKey;
      const copyCombo = isMacOS()
        ? e.metaKey && !e.ctrlKey && !e.altKey
        : e.ctrlKey && (e.shiftKey || plainCopies) && !e.altKey && !e.metaKey;
      if (e.type === "keydown" && (e.key === "c" || e.key === "C") && copyCombo && term.hasSelection()) {
        writeClipboardText(smartUnwrapSelection(term.getSelection(), term.cols));
        if (plainCopies) {
          e.preventDefault();
          term.clearSelection();
        }
        return false;
      }
      // Block Ctrl+V / Cmd+V from being sent to PTY as raw \x16 (^V).
      // Return false lets browser fire native paste event for our handler.
      if (e.type === "keydown" && (e.key === "v" || e.key === "V") && (e.metaKey || e.ctrlKey) && !e.altKey) {
        return false;
      }
      return true;
    });

    // Paste event listener — intercepts images and file paths from clipboard.
    // Text paste is handled natively by xterm (bracketed paste aware).
    // This fires on both Cmd+V and right-click paste.
    //
    // IMPORTANT: e.preventDefault() must happen synchronously (before any await)
    // or xterm's handler will process the event first. We decide synchronously
    // whether to intercept, then do async work.
    const onPaste = (e: ClipboardEvent) => {
      const cd = e.clipboardData;
      if (!cd) return;
      const items = Array.from(cd.items);
      // Check images FIRST — clipboard often has both text + image
      const imageItems = items.filter((i) => i.kind === "file" && i.type.startsWith("image/"));
      if (imageItems.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        const files = imageItems.map((i) => i.getAsFile()).filter(Boolean) as File[];
        if (!pastedTwice()) void typeFiles(files);
        return;
      }
      const text = e.clipboardData?.getData("text/plain");
      if (text) {
        e.preventDefault();
        e.stopPropagation();
        return void paste(text);
      }
      // No text and no image in clipboardData — likely file paths copied from
      // Finder/Explorer. preventDefault synchronously to block xterm from reading
      // a stale clipboard image, then check file paths async.
      e.preventDefault();
      e.stopPropagation();
      (async () => {
        // Check for file paths from system clipboard
        try {
          const paths = await window.electron?.ipcRenderer?.readClipboardFilePaths?.();
          if (paths && paths.length > 0) {
            window.electron?.ipcRenderer?.send(IPC.TERMINAL_WRITE, { id: sessionId, data: typedPaths(paths) });
            return;
          }
        } catch { /* IPC not available */ }
        // Try server-side clipboard text IPC (web mode)
        try {
          const text = await window.electron?.ipcRenderer?.clipboardReadText?.();
          if (text) {
            void paste(text);
            return;
          }
        } catch {}
        // Try browser Clipboard API
        try {
          const text = await navigator.clipboard.readText();
          if (text) {
            void paste(text);
            return;
          }
        } catch {}
        // Fallback: clipboard image read
        try {
          if (window.electron?.ipcRenderer?.readClipboardImage) {
            const base64 = await window.electron.ipcRenderer.readClipboardImage();
            if (base64) {
              const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
              const blob = new Blob([bytes], { type: "image/png" });
              if (!pastedTwice()) await typeFiles([blob]);
            }
          }
        } catch {}
      })();
    };
    // Use capture phase so we intercept images BEFORE xterm's internal paste
    // handler (which may stopPropagation, preventing bubbling to this container).
    el.addEventListener("paste", onPaste, true);

    // Prevent scroll-to-top on click/tap: when the user interacts with the
    // terminal, xterm focuses its helper textarea. The browser auto-scrolls
    // .xterm-viewport to bring the textarea into view, jumping to the top of
    // the scrollback buffer.
    const xtermTextarea = el.querySelector(".xterm-helper-textarea") as HTMLElement | null;

    // MOBILE SCROLL-TO-TOP FIX: block textarea focus entirely.
    // Tapping the terminal causes xterm to focus its hidden textarea →
    // virtual keyboard opens → viewport resizes → scroll jumps.
    // On mobile, all typing goes through SmartInput, so the textarea
    // focus is unnecessary. Also set position:fixed as extra safety
    // and prevent page-level scroll (SPA should never scroll).
    const origTextareaFocus = xtermTextarea
      ? HTMLElement.prototype.focus.bind(xtermTextarea) : null;
    const preventPageScroll = isTouch ? () => {
      if (window.scrollY !== 0 || window.scrollX !== 0) window.scrollTo(0, 0);
    } : null;
    if (preventPageScroll) window.addEventListener("scroll", preventPageScroll);
    // MOBILE SCROLL-TO-TOP FIX:
    // MOBILE TEXTAREA FIX: Block textarea focus to prevent keyboard popup
    // and scroll-to-top issues from focus-induced layout shifts.
    if (isTouch && xtermTextarea) {
      // Make textarea completely unfocusable from taps
      xtermTextarea.style.setProperty("pointer-events", "none", "important");
      xtermTextarea.style.setProperty("position", "fixed", "important");
      xtermTextarea.style.setProperty("top", "-9999px", "important");
      xtermTextarea.tabIndex = -1;

      // Smart keyboard: allow focus in normal buffer (at bottom) and alternate
      // buffer (TUI apps like vim, Claude Code need text input).
      // Block only when scrolled up in normal buffer or in selection mode.
      xtermTextarea.focus = (opts?: FocusOptions) => {
        if (selectionModeRef.current) return;
        if (!origTextareaFocus) return;
        const buf = term.buffer.active;
        if (buf.type === "normal") {
          const isAtBottom = buf.viewportY >= buf.baseY - 2;
          if (!isAtBottom) return;
        }
        origTextareaFocus(opts);
      };

    }

    // SCROLL GUARD: Event-driven approach that works WITH xterm v6's internal
    // scroll system instead of fighting it from outside.
    //
    // xterm v6 uses SmoothScrollableElement/Scrollable (VS Code infrastructure)
    // for all scrolling. The .xterm-viewport element is NOT a scroll container.
    // BufferService.isUserScrolling controls whether new output auto-scrolls to
    // bottom. When true, BufferService.scroll() preserves the user's position
    // (adjusting for buffer trimming). When false, it snaps to bottom.
    //
    // The problem: isUserScrolling is cleared by BufferService.scrollLines()
    // when a positive disp reaches ybase. External scroll corrections (like a
    // RAF loop calling scrollToLine) re-enter the scroll system, can overshoot
    // or undershoot, and fight with Viewport._sync/queueSync.
    //
    // Fix: Don't try to correct ydisp externally. Instead, rely on xterm's
    // built-in isUserScrolling mechanism. The only thing we need to do is:
    // 1. Track scrolled-up state for the UI (scroll-to-bottom button)
    // 2. Follow natural buffer trim drift (ydisp decrements by 1 per trim)
    // 3. Handle the edge case where ydisp hits 0 during heavy trimming
    //
    // For buffer trimming: when the buffer is full and the user is scrolled up,
    // BufferService.scroll() does ydisp = max(ydisp-1, 0). This is correct —
    // old content above the viewport is removed. We track this for the UI.
    let lastScrolledUp = false;
    let lastReading: string | undefined;

    // FROZEN OVERLAY: when user scrolls up, capture xterm screen content as
    // SCROLL LOCK: simple approach — pause all term.write() while scrolled up.
    // No overlay, no DOM hacking, no xterm patching. safeWrite() buffers data
    // and flushes when user scrolls to bottom. Terminal display stays frozen.

    // Track scroll position purely for the UI scroll-to-bottom button.
    // xterm handles viewport behavior natively — no write pausing needed.
    const trackScroll = () => {
      const buf = term.buffer.active;
      if (buf.type === "alternate") return;
      const isUp = buf.viewportY < buf.baseY;
      if (isUp !== lastScrolledUp) {
        lastScrolledUp = isUp;
        onScrolledUpChangeRef.current?.(isUp);
      }
      const reading = commands.reading();
      if (reading?.id !== lastReading) {
        lastReading = reading?.id;
        onReadingRef.current?.(reading);
      }
    };
    // Every new line scrolls. A flood of them needs one look, after the last.
    let scrolled = false;
    const disposableOnScroll = term.onScroll(() => {
      if (scrolled) return;
      scrolled = true;
      queueMicrotask(() => {
        scrolled = false;
        trackScroll();
      });
    });

    // Listen for scrollToBottom requests from parent (via window event)
    const handleScrollToBottom = (e: Event) => {
      if ((e as CustomEvent).detail?.sessionId === sessionId) term.scrollToBottom();
    };
    window.addEventListener("tron:scrollTermToBottom", handleScrollToBottom);

    const press = (data: string) => {
      echo?.suspend();
      typedLine.typed(data, shellTells());
      window.electron?.ipcRenderer.send(IPC.TERMINAL_WRITE, { id: sessionId, data });
    };
    const empty = async () => {
      // Given up now, a line that was just sent would be a program that is stopped.
      const unsure = typedLine.unsure();
      if (unsure) await new Promise<void>((done) => {
        onTaken = done;
        setTimeout(done, unsure);
      });
      const keys = typedLine.clearing(shellTells(), onWindowsRef.current);
      if (!keys) return;
      const settled = new Promise<void>((done) => {
        onPrompt = done;
        setTimeout(done, shellTells() ? 400 : 50);
      });
      press(keys);
      await settled;
    };
    // Each waits for the one before. Otherwise a line that has nothing to clear would overtake one that has.
    let turn = Promise.resolve();
    const inTurn = (run: () => Promise<void>) => (turn = turn.then(run).catch(() => {}));
    const unregisterTypist = registerTypist(sessionId, {
      empty: () => inTurn(empty),
      type: (line) => inTurn(async () => {
        // A shell that still starts shows the line twice, and may lose the Return.
        if (!marked) await (started ??= window.electron?.ipcRenderer.invoke(IPC.TERMINAL_AT_PROMPT, sessionId).catch(() => null));
        await empty();
        // A tab would complete something, and each of several lines would run on its own.
        const quoteTabs = !onWindowsRef.current && term.buffer.active.type === "normal";
        press(`${/[\t\r\n]/.test(line) ? asPaste(line, await pasteMode(), quoteTabs) : line}\r`);
      }),
      paste: (text) => void paste(text),
    });

    // A remote pane reconnected under the same id — its new SSH channel /
    // remote PTY starts at 80x30, so push the real size.
    const handleReattached = (e: Event) => {
      if ((e as CustomEvent).detail?.sessionId !== sessionId) return;
      window.electron?.ipcRenderer?.send(IPC.TERMINAL_RESIZE, { id: sessionId, cols: term.cols, rows: term.rows });
      void askAgain();
    };
    window.addEventListener("tron:terminalReattached", handleReattached);

    // ⌘↑/⌘↓ (dispatched by TerminalPane for the focused pane): scroll to the
    // previous/next shell command. Past the last one, snap back to the bottom.
    const handleJumpCommand = (e: Event) => {
      const d = (e as CustomEvent).detail as { sessionId?: string; dir?: -1 | 1 } | undefined;
      if (d?.sessionId !== sessionId || !d.dir || term.buffer.active.type !== "normal") return;
      commands.jump(d.dir);
    };
    window.addEventListener("tron:jumpCommand", handleJumpCommand);

    // Resize Logic — syncs xterm dimensions to backend PTY.
    // During reconnect settling, ResizeObserver resizes are deferred to avoid
    // sending premature SIGWINCH while the bounce-resize is in progress.
    let reconnectSettled = !reconnecting;
    // Declared here (before performResize) so it can be checked during resize.
    // Set true while the virtual keyboard is opening/closing on mobile.
    let viewportResizing = false;
    // Track last container dimensions to skip no-op fit() calls that would
    // trigger ResizeObserver → fit() → ResizeObserver feedback loops.
    let lastContainerW = 0;
    let lastContainerH = 0;
    let cell = 17;
    const measureCell = () => {
      const height = el.querySelector(".xterm-screen")?.clientHeight;
      if (height) cell = height / term.rows;
    };

    // Rather than resize when the box grows, move up as far as it takes to keep
    // the last line in view. Programs never notice.
    let shift = 0;
    const slide = () => {
      const hidden = covered.get();
      if (!hidden && !shift) return;
      const buffer = term.buffer.active;
      let next = 0;
      if (hidden && buffer.type === "alternate") next = Math.min(hidden, buffer.cursorY * cell);
      else if (hidden && buffer.viewportY < buffer.baseY) next = Math.min(hidden, buffer.viewportY * cell);
      else if (hidden) {
        let last = term.rows - 1;
        while (last > buffer.cursorY && !buffer.getLine(buffer.baseY + last)?.translateToString(true)) last--;
        next = Math.min(hidden, Math.max(0, (last + 1) * cell + 20 - (lastContainerH || el.clientHeight) + hidden));
      }
      next = Math.round(next);
      if (next === shift) return;
      shift = next;
      el.style.transform = shift ? `translateY(${-shift}px)` : "";
    };
    const stopSliding = covered.on("change", slide);
    const disposableOnRender = term.onRender(slide);

    const performResize = () => {
      if (!fitAddonRef.current || !xtermRef.current) return;
      if (!reconnectSettled) return;
      if (viewportResizing) return;

      // Skip if container dimensions haven't changed (prevents resize loops)
      const cw = el.clientWidth;
      const ch = el.clientHeight;
      if (cw === lastContainerW && ch === lastContainerH && lastContainerW > 0) return;

      // Minimum size guard: if the container is too small (< ~80px in either
      // axis), skip resize entirely. Prevents absurd 1-2 row/col terminals
      // (e.g. panes collapsed by maximize) that cause massive reflow and
      // flicker. The PTY keeps its previous dimensions.
      const fontSize = xtermRef.current?.options.fontSize || 14;
      if (ch < fontSize * 5 || cw < fontSize * 5) return;
      lastContainerW = cw;
      lastContainerH = ch;

      try {
        const inAltBuffer = xtermRef.current.buffer.active.type === "alternate";

        // Save scroll state BEFORE fit() — fit() recalculates rows and can
        // reset the viewport scroll position, causing a visible jump.
        // In alternate buffer, scrollback doesn't exist so skip save/restore.
        const buf = xtermRef.current.buffer.active;
        const wasAtBottom = inAltBuffer || buf.viewportY >= buf.baseY;
        const savedViewportY = buf.viewportY;

        fitAddonRef.current.fit();
        measureCell();

        // Restore scroll position after fit() reflow.
        // fit() is synchronous (unlike term.write), so restore immediately.
        if (!inAltBuffer) {
          if (wasAtBottom) xtermRef.current.scrollToBottom();
          else xtermRef.current.scrollToLine(savedViewportY);
          trackScroll();
        }
        slide();
        const { cols, rows } = xtermRef.current;

        if (
          window.electron &&
          Number.isInteger(cols) &&
          Number.isInteger(rows)
        ) {
          noteSize(el, cols, rows);
          window.electron.ipcRenderer.send(IPC.TERMINAL_RESIZE, {
            id: sessionId,
            cols,
            rows,
          });
        }
      } catch (e) {
        console.error("Resize failed:", e);
      }
    };

    // Time-based trailing-edge resize debounce — limits fit() + SIGWINCH to
    // at most once per 100ms of no resize events. This is critical for TUIs
    // (Claude Code, vim, etc.) which do expensive full redraws on each
    // SIGWINCH. RAF-based debouncing would fire 60x/sec and cause visible
    // flickering as the TUI redraws on every frame.
    let resizeTimer: ReturnType<typeof setTimeout> | undefined;
    let splitDragging = false;
    const debouncedResize = () => {
      if (splitDragging) return; // defer fit() during split drag
      clearTimeout(resizeTimer);
      // Longer debounce on mobile — fit() is expensive and keyboard transitions
      // generate many resize events. 250ms prevents layout thrashing.
      resizeTimer = setTimeout(performResize, isTouch ? 250 : 100);
    };

    // Defer fit() during SplitPane drag to eliminate ALL xterm redraws
    const onSplitDragStart = () => { splitDragging = true; };
    const onSplitDragEnd = () => {
      splitDragging = false;
      performResize(); // one clean fit() at final size
    };
    window.addEventListener("tron:splitDragStart", onSplitDragStart);
    window.addEventListener("tron:splitDragEnd", onSplitDragEnd);

    // NOTE: No performResize() calls here! We defer until after history +
    // listener are set up (see getHistory .then() below).

    // ---- AI CLI auto-resume (app restart) ----
    // When the restored history shows Claude Code / Codex was live at quit,
    // resolve the EXACT session id from the CLI's own session store (main
    // process fingerprints the transcript against candidate session files),
    // wait for the fresh shell prompt, then type the resume command. No
    // confident id match → do nothing.
    let resumeTimer: ReturnType<typeof setInterval> | undefined;
    const cancelAgentResume = () => {
      if (resumeTimer) { clearInterval(resumeTimer); resumeTimer = undefined; }
    };
    const scheduleAgentResume = (brand: ExternalAgentBrand, resumeSessionId: string) => {
      const cmd = buildResumeCommand(brand, resumeSessionId);
      if (!cmd || !window.electron) return;
      const startedAt = Date.now();
      let atPrompt = false;
      void window.electron.ipcRenderer.invoke(IPC.TERMINAL_AT_PROMPT, sessionId).then((waits) => (atPrompt = !!waits), () => {});
      // Starship/p10k prompts are a bare `❯` the generic idle classifier
      // doesn't know; accept one only when stable across two polls so a
      // mid-replay frame can't trigger the send.
      let barePromptTicks = 0;
      resumeTimer = setInterval(() => {
        if (!mounted || Date.now() - startedAt > 15000) { cancelAgentResume(); return; }
        // Fire only at a clean idle prompt — replayed history still shows the
        // old CLI frame above, so this waits for the NEW shell to be ready
        // and holds off if the user has started typing.
        const tail = readScreenBuffer(sessionId, 5);
        if (!tail || !tail.trim()) return; // no reader / nothing rendered yet
        const lines = tail.split("\n").map((l) => l.trim()).filter(Boolean);
        const lastLine = lines[lines.length - 1] || "";
        barePromptTicks = /^[❯›]$/.test(lastLine) ? barePromptTicks + 1 : 0;
        if (!atPrompt && classifyTerminalOutput(tail) !== "idle" && barePromptTicks < 2) return;
        cancelAgentResume();
        window.electron?.ipcRenderer?.send(IPC.TERMINAL_WRITE, { id: sessionId, data: cmd + "\r" });
      }, 500);
    };

    // ---- IPC Listeners ----
    let mounted = true;
    let removeIncomingListener: (() => void) | undefined;
    let removeEchoListener: (() => void) | undefined;

    if (window.electron) {
      // Echo listener (for agent writes) — safe to register immediately
      const handleEcho = (_: any, data: string) => {
        receive(data);
      };
      removeEchoListener = window.electron.ipcRenderer.on(
        terminalEchoChannel(sessionId),
        handleEcho,
      );

      // In web mode (WS bridge) or Electron remote sessions, register the
      // incoming data listener IMMEDIATELY to capture PTY output during the
      // async getHistory() round-trip. Over WebSocket, the latency is high
      // enough that the shell prompt arrives before getHistory resolves and
      // is lost. In local Electron mode, IPC is near-instant so we register
      // after history (original behavior — prevents duplication on reconnect).
      const isWebBridge = !isElectronApp() || isRemoteSession(sessionId);
      let earlyDataBuf: IncomingData[] | null = isWebBridge ? [] : null;

      if (isWebBridge) {
        removeIncomingListener = window.electron.ipcRenderer.on(
          IPC.TERMINAL_INCOMING_DATA,
          (message: IncomingData) => {
            if (message.id !== sessionId) return;
            if (earlyDataBuf) earlyDataBuf.push(message);
            else intake.take(message);
          },
        );
      }

      const SNAPSHOT_KEY = termSnapshotKey(sessionId);

      const finishSetup = (answer?: string, knownReconnect = false) => {
          if (!mounted) return;
          const { history, note } = takeSaid(answer ?? "");

          // Prefer saved history from loaded tabs (pendingHistory) over server
          // getHistory. In web mode, the fresh PTY outputs a shell prompt before
          // getHistory responds, making it non-empty and masking the saved content.
          let effectiveHistory = (pendingHistory && takeSaid(pendingHistory).history) || history || undefined;
          // The commands in it, and the one that still runs, are known however much of it is drawn.
          if (effectiveHistory && !getBlocks(sessionId).length) captureBlocks(effectiveHistory);
          // A command that was still running when its shell ended has ended with it.
          if (!knownReconnect) forgetRunning(sessionId);
          // On mobile, truncate history to reduce write time and layout thrashing.
          // Scrollback is limited to 1000 lines anyway, so excess data is discarded.
          if (effectiveHistory && isTouch && effectiveHistory.length > 20000) {
            effectiveHistory = effectiveHistory.slice(effectiveHistory.indexOf("\n", effectiveHistory.length - 20000) + 1);
          }

          // Suppress outgoing onData → PTY during history replay.
          // Raw history contains terminal queries (DA1/DA2/DSR) that xterm responds
          // to — without suppression, responses like ESC[>1;2c get sent to the PTY
          // and the shell echoes them as garbage text ("/1;2c_").
          if (effectiveHistory || knownReconnect) {
            suppressOutgoingRef.current = true;
          }

          // Try SerializeAddon snapshot for visual restore.
          // Snapshots capture the rendered framebuffer (no raw escape sequences)
          // so they restore cleanly even after TUI sessions.
          let usedSnapshot = false;
          let snapshotData: { data: string; cols: number; rows: number; inAltBuffer?: boolean } | null = null;
          try {
            const raw = localStorage.getItem(SNAPSHOT_KEY);
            if (raw) {
              const snap = JSON.parse(raw) as { data: string; cols: number; rows: number; inAltBuffer?: boolean };
              if (snap.data && snap.cols && snap.rows && !snap.inAltBuffer) {
                snapshotData = snap;
              }
            }
          } catch { /* ignore */ }

          // Use snapshot for true reconnects (page reload with live PTY).
          // Strip mouse/focus report ENABLE sequences from the serialized
          // snapshot — SerializeAddon re-emits `?1003h`/`?1004h` for fidelity,
          // but replaying them into a shell view silently re-arms mouse/focus
          // reporting with no program to own it (a live TUI re-enables via its
          // own output). Left unfixed, mouse moves leak `<..M` onto the prompt.
          if ((knownReconnect || isDisconnected) && snapshotData) {
            term.resize(snapshotData.cols, snapshotData.rows);
            term.write(stripInputReportEnables(snapshotData.data));
            usedSnapshot = true;
          }

          // Fallback: write raw history with alternate-buffer sections stripped.
          if (!usedSnapshot && effectiveHistory) {
            const cleanHistory = stripAltBuffer(effectiveHistory);
            // Normal zsh prompts also include erase-line and bracketed-paste
            // escapes. Only an alternate screen indicates a TUI history.
            const hadTui = /\x1b\[\?(?:1049|1047|47)h/.test(effectiveHistory);

            if (hadTui) {
              // TUI content was stripped. Try the snapshot as a better restore
              // source (saved on beforeunload/unmount, captures visual state).
              // This handles app restart after running a TUI.
              if (snapshotData) {
                term.resize(snapshotData.cols, snapshotData.rows);
                term.write(stripInputReportEnables(snapshotData.data));
                usedSnapshot = true;
              } else {
                // No snapshot available — strip ALL escape sequences and show
                // clean text tail so user sees recent shell commands/output.
                // eslint-disable-next-line no-control-regex
                const plainText = cleanHistory.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, "") // complete OSC first (payloads leak otherwise)
                  // eslint-disable-next-line no-control-regex
                  .replace(/\x1b(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "")
                  .replace(/[^\n]*\r(?!\n)/g, ""); // Handle \r overwrites
                const lines = plainText.split("\n").filter(l => l.trim());
                const tail = lines.slice(-100).join("\r\n");
                if (tail.trim()) term.write(tail + "\r\n");
              }
            } else {
              // No TUI — safe to replay with just DA/DSR query stripping.
              // Also drop mouse/focus enables so replayed scrollback can't
              // re-arm reporting at the restored shell prompt.
              // eslint-disable-next-line no-control-regex
              const safeHistory = stripInputReportEnables(
                cleanHistory.replace(/\x1b\[[\?>]?[\d;]*[cn]/g, ""),
              );
              if (safeHistory) programStatus.replay(() => term.write(safeHistory));
            }
          }

          // If we're still in alternate buffer (TUI still running),
          // clear the screen so the SIGWINCH bounce triggers a clean redraw.
          if (knownReconnect && term.buffer.active.type === "alternate") {
            term.write("\x1b[2J\x1b[H");
          }

          // Web mode: early data that arrived during the getHistory round-trip.
          const early = earlyDataBuf?.map((message) => message.data).join("") ?? "";
          const at = earlyDataBuf?.at(-1)?.at;
          recall(note);
          // Below a saved history goes all that the new shell has printed, also before anybody listened.
          if (pendingHistory && history.endsWith(early)) intake.take({ data: history, at });
          // WebSocket history can already include the initial prompt.
          else intake.take({ data: early && (usedSnapshot || !history.endsWith(early)) ? early : "", at });
          earlyDataBuf = null; // switch to direct write mode
          if (isWebBridge) void intake.begin();

          // Electron mode: register listener after history (original behavior)
          if (!isWebBridge) {
            removeIncomingListener = window.electron.ipcRenderer.on(
              IPC.TERMINAL_INCOMING_DATA,
              ({ id, data, at }: IncomingData) => {
                if (id === sessionId) intake.take({ data, at });
              },
            );
          }

          if (knownReconnect) {
            // Fit locally to get correct dimensions
            try { fitAddon.fit(); } catch { /* ignore */ }

            // Force the running app to redraw via SIGWINCH bounce.
            // The kernel ignores same-size resize (no SIGWINCH), so we
            // shrink by 1 col then restore — two SIGWINCHs guaranteed.
            // The loading overlay hides the terminal, so all redraws happen
            // behind it — the user only sees the final clean state.
            if (term.cols > 2) {
              redrawProgram(() => {
                suppressOutgoingRef.current = false;
              });
            } else {
              suppressOutgoingRef.current = false;
              reconnectSettled = true;
              performResize();
            }

            // Allow ResizeObserver resizes after bounce settles (300ms).
            // The loading overlay handles visual hiding — no opacity manipulation needed.
            setTimeout(() => {
              reconnectSettled = true;
              performResize();
            }, 300);
          } else {
            // Fresh session or split remount — sync dimensions normally.
            // Re-enable outgoing writes (suppressed during history replay).
            suppressOutgoingRef.current = false;
            performResize();
            if (!isTouch) setTimeout(performResize, 250);

            // App restart restore: persisted history + a fresh PTY (not a
            // page-refresh reconnect, not a saved-tab load). One check per
            // session per app run — remounts of live sessions must never
            // type a resume command into an already-running CLI.
            if (!pendingHistory && !isDisconnected && history && !attemptedAgentResume.has(sessionId)) {
              attemptedAgentResume.add(sessionId);
              const brand = detectResumableAgent(history);
              if (brand) {
                void (async () => {
                  try {
                    const fragments = extractResumeFragments(history);
                    const cwd = await window.electron?.ipcRenderer?.invoke?.(IPC.TERMINAL_GET_CWD, sessionId);
                    if (!cwd || fragments.length < 2) return;
                    const res = await window.electron?.ipcRenderer?.invoke?.(
                      IPC.AGENT_FIND_RESUME_SESSION,
                      { brand, cwd, fragments },
                    );
                    if (res?.sessionId && mounted) scheduleAgentResume(brand, res.sessionId);
                  } catch { /* store unavailable (web/demo mode) — skip */ }
                })();
              }
            }
          }

          // The cover may have taken the focus. By now someone may also be typing elsewhere.
          setTimeout(() => {
            if (document.activeElement === document.body && isActiveRef.current) giveKeysBack();
          }, 350);
      };

      // Always fetch history — on page reload (mobile OS kill, manual refresh),
      // xterm starts with an empty buffer. Even for reconnected sessions, we
      // need history to restore previous output before doing the bounce-resize.
      window.electron.ipcRenderer
        .getHistory(sessionId)
        .then((history: string) => finishSetup(history, reconnecting))
        .catch(() => finishSetup(undefined, reconnecting));
    } else if (sessionId.startsWith("mock-")) {
      term.write("\r\n\x1b[31m[Error] Failed to connect to terminal server.\x1b[0m\r\n");
      term.write("\x1b[33mPlease reload the page to try again.\x1b[0m\r\n");
    } else {
      term.write("\r\n\x1b[33m[Mock Mode] Electron not detected.\x1b[0m\r\n");
    }

    // Touch scroll — xterm v6 has no built-in touch scroll support.
    // The .xterm-screen canvas sits on top of .xterm-viewport (the native
    // scroll container), so touch events never reach it. We manually
    // translate touch-move deltas into term.scrollLines() calls.
    let touchStartY = 0;
    let touchAccum = 0;

    // The keyboard's own animation sends touch moves that would scroll to the top,
    // and panes that do shrink with it should resize once, when it has settled.
    let viewportResizeTimer: ReturnType<typeof setTimeout> | undefined;
    const vv = isTouch ? window.visualViewport : null;
    const onViewportResize = () => {
      viewportResizing = true;
      clearTimeout(resizeTimer);
      clearTimeout(viewportResizeTimer);
      viewportResizeTimer = setTimeout(() => {
        viewportResizing = false;
        performResize();
      }, 500);
    };
    vv?.addEventListener("resize", onViewportResize);

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || viewportResizing) return;
      // In selection mode, touch is handled by the native text overlay — skip
      if (selectionModeRef.current) return;
      touchStartY = e.touches[0].clientY;
      touchAccum = 0;
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 1 || viewportResizing || selectionModeRef.current) return;
      const touch = e.touches[0];
      const dy = touchStartY - touch.clientY;
      touchStartY = touch.clientY;
      touchAccum += dy;
      const lines = Math.trunc(touchAccum / cell);
      if (lines !== 0) {
        term.scrollLines(lines);
        touchAccum -= lines * cell;
      }
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });

    // A dropped file is typed as its path. Only what has no place on this computer is copied.
    const onDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const onDrop = (e: DragEvent) => {
      const files = e.dataTransfer?.files;
      if (!files || files.length === 0) return;
      e.preventDefault();
      e.stopPropagation();
      void typeFiles(Array.from(files));
    };
    el.addEventListener("dragover", onDragOver);
    el.addEventListener("drop", onDrop);

    // ResizeObserver — covers both window resize and container layout changes
    // (e.g. agent overlay expand/collapse). No separate window resize listener
    // needed — that would cause duplicate fit() calls on every resize event.
    const resizeObserver = new ResizeObserver(debouncedResize);
    resizeObserver.observe(el);

    // Periodically snapshot the terminal state via SerializeAddon so
    // reconnect can restore a clean visual state instead of replaying raw
    // PTY escape sequences (which garble cursor-positioned TUI output).
    // Only re-serialize after new output, and never store an alt-buffer (TUI)
    // frame — restore ignores those, so they'd just burn quota.
    let snapshotDirty = true;
    const disposableSnapshotDirty = term.onWriteParsed(() => { snapshotDirty = true; });
    const saveSnapshot = () => {
      if (!snapshotDirty) return;
      snapshotDirty = false;
      const key = termSnapshotKey(sessionId);
      try {
        const data = term.buffer.active.type === "alternate"
          ? null
          : serializeWithinBudget((scrollback) => serializeAddon.serialize({ scrollback }));
        if (!data) {
          localStorage.removeItem(key);
          return;
        }
        localStorage.setItem(key, JSON.stringify({ data, cols: term.cols, rows: term.rows }));
      } catch {
        // Quota: drop it rather than leave a stale snapshot to be restored
        try { localStorage.removeItem(key); } catch { /* storage unavailable */ }
      }
    };
    const snapshotTimer = setInterval(saveSnapshot, 10000);
    const snapshotOnHide=()=>{if(document.hidden)saveSnapshot()};
    document.addEventListener("visibilitychange",snapshotOnHide);
    window.addEventListener("pagehide",saveSnapshot);
    window.addEventListener("beforeunload", saveSnapshot);

    // Send Input
    let activityFired = false;
    const disposableOnData = term.onData((data) => {
      // Suppress outgoing writes during reconnect (prevents DSR corruption)
      if (suppressOutgoingRef.current || !canSendInput(sessionId)) return;
      echo?.type(data);
      if (term.buffer.active.type === "normal") typedLine.typed(data, shellTells());

      // Real user input claims the session — abort any pending AI-CLI
      // auto-resume. Escape-prefixed data (DA/DSR responses, arrows) ignored.
      if (data === "\r" || (data.length === 1 && data >= " ")) cancelAgentResume();

      // Ctrl+C in terminal only sends to PTY — agent stop is handled by SmartInput only

      if (!activityFired && data === "\r") {
        activityFired = true;
        onActivity?.();
        onFirstCommand?.();
      }

      if (window.electron) {
        window.electron.ipcRenderer.send(IPC.TERMINAL_WRITE, {
          id: sessionId,
          data: applyCtrl(sessionId, data),
        });
      }
    });

    return () => {
      mounted = false;
      window.removeEventListener("tron:externalWrite",resetEcho);
      echo?.dispose();
      cancelAgentResume();
      // Save final snapshot before unmount — must run BEFORE term.dispose()
      try { saveSnapshot(); } catch { /* term may already be disposed */ }
      clearInterval(snapshotTimer);
      disposableSnapshotDirty.dispose();
      document.removeEventListener("visibilitychange",snapshotOnHide);
      window.removeEventListener("pagehide",saveSnapshot);
      window.removeEventListener("beforeunload", saveSnapshot);
      clearTimeout(resizeTimer);
      window.removeEventListener("tron:splitDragStart", onSplitDragStart);
      window.removeEventListener("tron:splitDragEnd", onSplitDragEnd);
      unregisterReaders();
      setAlternateBuffer(sessionId, false);
      clearBlocks(sessionId);
      pictures.dispose();
      programStatus.dispose();
      waiting.dispose();
      stopCalls();
      commands.stop();
      stopWebgl();
      stopAligning();
      term.dispose();
      xtermRef.current = null;
      fitAddonRef.current = null;
      searchAddonRef.current = null;
      resizeObserver.disconnect();
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      vv?.removeEventListener("resize", onViewportResize);
      clearTimeout(viewportResizeTimer);
      if (preventPageScroll) window.removeEventListener("scroll", preventPageScroll);
      // Restore original textarea focus + clean up mobile listeners
      if (xtermTextarea && origTextareaFocus) {
        xtermTextarea.focus = origTextareaFocus;
      }
      stopSliding();
      disposableOnRender.dispose();
      disposableOnScroll.dispose();
      window.removeEventListener("tron:scrollTermToBottom", handleScrollToBottom);
      unregisterTypist();
      window.removeEventListener("tron:terminalReattached", handleReattached);
      window.removeEventListener("tron:outputMissing", onMissing);
      window.removeEventListener("tron:jumpCommand", handleJumpCommand);
      el.removeEventListener("dragover", onDragOver);
      el.removeEventListener("drop", onDrop);
      el.removeEventListener("paste", onPaste, true);
      el.removeEventListener("copy", onCopy, true);
      disposableBufferChange.dispose();
      if (removeIncomingListener) removeIncomingListener();
      window.electron?.ipcRenderer?.send(IPC.TERMINAL_DRAWN, { id: sessionId, at: null });
      if (removeEchoListener) removeEchoListener();
      disposableOnData.dispose();
    };
  }, [sessionId]); // Only recreate on session change — NOT on theme change

  // ---- Listen for programmatic clear requests (from useHotkey when SmartInput has focus) ----
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.sessionId === sessionId && xtermRef.current) {
        xtermRef.current.clear();
        // Also clear server-side history so it doesn't reappear after page refresh
        window.electron?.ipcRenderer?.invoke?.(IPC.TERMINAL_CLEAR_HISTORY, sessionId)?.catch?.(() => {});
      }
    };
    window.addEventListener("tron:clearTerminal", handler);
    return () => window.removeEventListener("tron:clearTerminal", handler);
  }, [sessionId]);

  useEffect(() => {
    const on = (name: string, run: () => void) => {
      const listener = (e: Event) => (e as CustomEvent).detail?.sessionId === sessionId && run();
      window.addEventListener(name, listener);
      return () => window.removeEventListener(name, listener);
    };
    const stops = [
      on("tron:terminalSearch", () => {
        const [selected] = (xtermRef.current?.getSelection() ?? "").split("\n");
        // At once, or the first letter that follows would go to the box.
        flushSync(() => setFinding((was) => ({ query: selected || lastQuery.current, round: (was?.round ?? 0) + 1 })));
      }),
      on("tron:terminalSearchClose", () => {
        setFinding(null);
        searchAddonRef.current?.clearDecorations();
      }),
    ];
    return () => stops.forEach((stop) => stop());
  }, [sessionId]);

  // ---- Theme update — lightweight, no terminal recreation ----
  useEffect(() => {
    if (xtermRef.current) {
      Object.assign(xtermRef.current.options, terminalColours(resolvedTheme, isFinding));
    }
  }, [resolvedTheme, isFinding]);

  useLayoutEffect(() => {
    if (isActive && xtermRef.current) drawNow(xtermRef.current);
  }, [isActive]);

  useEffect(() => {
    if (!isActive) return;
    // Another keyboard may have been chosen meanwhile.
    void readKeyboard();
    const onReturn = () => {
      void readKeyboard();
      repaint(xtermRef.current);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") onReturn();
    };
    window.addEventListener("focus", onReturn);
    window.addEventListener("pageshow", onReturn);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("pageshow", onReturn);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isActive]);

  // ---- Refresh on pane focus regain (split-pane case) ----
  // Tab switch is covered above via isActive. Inter-pane focus changes inside
  // the same tab don't toggle isActive — listen for focus/click on our own
  // wrapper element and refresh xterm so stale cells repaint immediately.
  useEffect(() => {
    if (!isActive) return;
    const root = terminalRef.current?.parentElement;
    if (!root) return;
    let refreshScheduled = false;
    const scheduleRefresh = () => {
      if (refreshScheduled) return;
      refreshScheduled = true;
      requestAnimationFrame(() => {
        refreshScheduled = false;
        repaint(xtermRef.current);
      });
    };
    root.addEventListener("focusin", scheduleRefresh);
    root.addEventListener("pointerdown", scheduleRefresh);
    return () => {
      root.removeEventListener("focusin", scheduleRefresh);
      root.removeEventListener("pointerdown", scheduleRefresh);
    };
  }, [isActive]);

  const find = (query: string, back = false) => {
    const search = searchAddonRef.current;
    lastQuery.current = query;
    if (!query) return search?.clearDecorations();
    const options = { regex: false, caseSensitive: false, incremental: !back, decorations: findColours(resolvedTheme) };
    if (back) search?.findPrevious(query, options);
    else search?.findNext(query, options);
  };
  const closeFind = () => {
    setFinding(null);
    searchAddonRef.current?.clearDecorations();
    (document.activeElement as HTMLElement | null)?.blur();
    giveKeysBack();
  };

  return (
    <div className="shell" data-testid="terminal">
      <div ref={terminalRef} className="shell-screen" data-waiting={loading || undefined} />
      {loading && <i className="spinner" aria-label="Loading" />}
      {finding && <TerminalFind key={finding.round} initial={finding.query} matches={matches} onFind={find} onClose={closeFind} />}
    </div>
  );
};

export default memo(Terminal);
