import { useSyncExternalStore } from "react";
import type changes from "../../../shared/changes.cjs";
import type { Note, Quoted } from "./rows";

export interface Scope {
  against: changes.Against;
  /** The request, when it is about one. */
  id?: string;
}

/** Lines of one file that someone pressed. What is typed in the box belongs to them. */
export interface Mark {
  path: string;
  lines: Quoted[];
  keys: string[];
  /** The comment that this one replaces. */
  editing?: string;
}

interface State {
  shown: boolean;
  scope: Scope;
  /** The conversation comes when the sheet goes, because a request was just sent to it. */
  thread: boolean;
  mark: Mark | null;
  notes: Note[];
}

const NOTHING: State = { shown: false, scope: { against: "commit" }, thread: false, mark: null, notes: [] };
const states = new Map<string, State>();
const listeners = new Set<() => void>();
let made = 0;

const stateOf = (sessionId: string) => states.get(sessionId) ?? NOTHING;
function change(sessionId: string, next: Partial<State>) {
  states.set(sessionId, { ...stateOf(sessionId), ...next });
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useChanges = (sessionId: string) => useSyncExternalStore(subscribe, () => stateOf(sessionId));

export const showChanges = (sessionId: string, scope: Scope = { against: "commit" }) => change(sessionId, { shown: true, scope, thread: false });
export const hideChanges = (sessionId: string, thread = false) => change(sessionId, { shown: false, thread, mark: null });
export const chooseScope = (sessionId: string, scope: Scope) => change(sessionId, { scope });
export const mark = (sessionId: string, lines: Mark | null) => change(sessionId, { mark: lines });

/** Turns what was typed into a comment on the marked lines. */
export function addNote(sessionId: string, text: string): boolean {
  const { mark: marked, notes } = stateOf(sessionId);
  if (!marked || !text.trim()) return false;
  const was = notes.find((note) => note.id === marked.editing);
  const note: Note = { id: was?.id ?? `${++made}`, path: marked.path, lines: marked.lines, text: text.trim() };
  change(sessionId, { mark: null, notes: was ? notes.map((other) => (other === was ? note : other)) : [...notes, note] });
  return true;
}

/** Marks the lines of a comment again, so that what is typed next replaces it. */
export function editNote(sessionId: string, note: Note, keys: string[]) {
  change(sessionId, { mark: { path: note.path, lines: note.lines, keys, editing: note.id } });
}

export const removeNote = (sessionId: string, id: string) => change(sessionId, { notes: stateOf(sessionId).notes.filter((note) => note.id !== id) });

export const giveBackNotes = (sessionId: string, notes: Note[]) => change(sessionId, { notes: [...notes, ...stateOf(sessionId).notes] });

/** The comments, which leave the sheet with this. */
export function takeNotes(sessionId: string): Note[] {
  const { notes } = stateOf(sessionId);
  change(sessionId, { notes: [], mark: null });
  return notes;
}
