import { extractFilename } from "../utils/platform";

export interface OpenFile {
  text: string;
  /** What the file held when it was last read or written. */
  saved: string;
  eol: "\n" | "\r\n";
}

/** Text that is not saved yet, by pane. A pane can be rebuilt at any time and must not take the text with it. */
const drafts = new Map<string, OpenFile & { path: string }>();

export const getDraft = (sessionId: string): OpenFile | undefined => drafts.get(sessionId);
export const dropDraft = (sessionId: string) => drafts.delete(sessionId);

export function keepDraft(sessionId: string, path: string, file: OpenFile) {
  if (file.text === file.saved) drafts.delete(sessionId);
  else drafts.set(sessionId, { ...file, path });
}

/** Says which files would lose changes. Without ids it looks at all of them. */
export function unsavedChanges(sessionIds: string[] = [...drafts.keys()]): string | null {
  const names = sessionIds.flatMap((id) => drafts.get(id)?.path ?? []).map(extractFilename);
  if (!names.length) return null;
  return names.length === 1 ? `Changes in ${names[0]} are not saved.` : `Changes in ${names.length} files are not saved.`;
}
