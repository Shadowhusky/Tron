/**
 * Global registry for reading the xterm.js active screen buffer.
 *
 * TUI programs (vim, htop, claude, etc.) use cursor positioning and alternate
 * screen buffers, so raw PTY history is garbled. Reading from xterm's
 * `buffer.active` gives us the rendered screen content instead.
 *
 * Terminal.tsx registers a reader on mount; useAgentRunner reads from it.
 */
import { useSyncExternalStore } from "react";
import type { Run } from "../features/terminal/miniScreen";
import type { Wait } from "../features/terminal/waiting";

/** `above` of the lines have left the screen. */
export type ScreenBufferReader = (lines: number) => { text: string; above: number };

const readers = new Map<string, ScreenBufferReader>();

export function registerScreenBufferReader(
  sessionId: string,
  reader: ScreenBufferReader,
) {
  readers.set(sessionId, reader);
}

export function unregisterScreenBufferReader(sessionId: string) {
  readers.delete(sessionId);
}

export function readScreenBuffer(
  sessionId: string,
  lines: number,
): string | null {
  return readLastLines(sessionId, lines)?.text ?? null;
}

/** The same, for whoever has to know what is still on the screen. */
export const readLastLines = (sessionId: string, lines: number) => readers.get(sessionId)?.(lines) ?? null;

// --- Everything a terminal still has, for looking something up ---

const lineReaders = new Map<string, () => string[]>();

export function registerLineReader(sessionId: string, reader: () => string[]) {
  lineReaders.set(sessionId, reader);
}

export function unregisterLineReader(sessionId: string) {
  lineReaders.delete(sessionId);
}

/** Every line in one piece, however wide the terminal is. */
export const readAllLines = (sessionId: string): string[] => lineReaders.get(sessionId)?.() ?? [];

// --- Viewport text reader (returns only the currently visible lines) ---

export type ViewportTextReader = () => string;

const viewportTextReaders = new Map<string, ViewportTextReader>();

export function registerViewportTextReader(
  sessionId: string,
  reader: ViewportTextReader,
) {
  viewportTextReaders.set(sessionId, reader);
}

export function unregisterViewportTextReader(sessionId: string) {
  viewportTextReaders.delete(sessionId);
}

export function readViewportText(sessionId: string): string {
  const reader = viewportTextReaders.get(sessionId);
  if (!reader) return "";
  return reader();
}

// --- The last rows in colour, for the overview of every session ---

const rowReaders = new Map<string, (count: number) => Run[][]>();

export function registerRowReader(sessionId: string, reader: (count: number) => Run[][]) {
  rowReaders.set(sessionId, reader);
}

export function unregisterRowReader(sessionId: string) {
  rowReaders.delete(sessionId);
}

export const readLastRows = (sessionId: string, count: number): Run[][] => rowReaders.get(sessionId)?.(count) ?? [];

// --- Full-screen programs (vim, htop, less) use the alternate buffer ---

const alternate = new Set<string>();
const alternateListeners = new Set<() => void>();

export function setAlternateBuffer(sessionId: string, on: boolean) {
  if (alternate.has(sessionId) === on) return;
  if (on) alternate.add(sessionId);
  else alternate.delete(sessionId);
  alternateListeners.forEach((listener) => listener());
}

export const isAlternateBuffer = (sessionId: string) => alternate.has(sessionId);

const onAlternateChange = (listener: () => void) => {
  alternateListeners.add(listener);
  return () => { alternateListeners.delete(listener); };
};

export const useAlternateBuffer = (sessionId: string) =>
  useSyncExternalStore(onAlternateChange, () => alternate.has(sessionId));

// --- What the program in front waits for ---

const waits = new Map<string, Wait>();
const waitListeners = new Set<() => void>();

export function recordWait(sessionId: string, wait: Wait | null) {
  if ((waits.get(sessionId) ?? null) === wait) return;
  if (wait) waits.set(sessionId, wait);
  else waits.delete(sessionId);
  waitListeners.forEach((listener) => listener());
}

const onWaitChange = (listener: () => void) => {
  waitListeners.add(listener);
  return () => { waitListeners.delete(listener); };
};

export const readWait = (sessionId: string): Wait | null => waits.get(sessionId) ?? null;
export const useWait = (sessionId: string) => useSyncExternalStore(onWaitChange, () => readWait(sessionId));

// --- How far a terminal is scrolled up ---

/** The first row on screen, and the first row of the last screenful: the same when nothing is scrolled up. */
export type ScrollPosition = { top: number; bottom: number; cols: number };

const scrollReaders = new Map<string, () => ScrollPosition>();

export function registerScrollReader(sessionId: string, reader: () => ScrollPosition) {
  scrollReaders.set(sessionId, reader);
}

export function unregisterScrollReader(sessionId: string) {
  scrollReaders.delete(sessionId);
}

// Tests and measurements read terminals here.
Object.assign(globalThis, {
  __tronScreen: (sessionId: string, lines?: number) => (lines ? readScreenBuffer(sessionId, lines) : readViewportText(sessionId)),
  __tronScroll: (sessionId: string) => scrollReaders.get(sessionId)?.() ?? null,
});

// --- Selection reader (for context menu Copy / Ask Agent / Add to Input) ---

export type SelectionReader = () => string;

const selectionReaders = new Map<string, SelectionReader>();

export function registerSelectionReader(
  sessionId: string,
  reader: SelectionReader,
) {
  selectionReaders.set(sessionId, reader);
}

export function unregisterSelectionReader(sessionId: string) {
  selectionReaders.delete(sessionId);
}

export function getTerminalSelection(sessionId: string): string {
  const reader = selectionReaders.get(sessionId);
  if (!reader) return "";
  return reader();
}
