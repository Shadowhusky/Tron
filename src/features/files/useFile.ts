import { useCallback, useEffect, useState } from "react";
import { IPC } from "../../constants/ipc";
import { getDraft, keepDraft, type OpenFile } from "../../services/drafts";
import { getRemoteConnection } from "../../services/remote-bridge";
import { sayError } from "../../utils/sayError";
import type { FileHome } from "./fileHome";
import { readText, writeText } from "./fileText";

interface Reply {
  success: boolean;
  content?: string;
  error?: string;
}

/** Why the last save did not happen. */
export type Trouble = { is: "changed" } | { is: "failed"; text: string };

function reason(error = "", does: "open" | "change" = "change"): string {
  if (/EACCES|EPERM|permission denied/i.test(error)) return `You are not allowed to ${does} this file.`;
  if (/ENOENT|no such file/i.test(error)) return "It is not there any more.";
  if (/EROFS|read-only file system/i.test(error)) return "This disk cannot be written to.";
  if (/ENOSPC|no space left/i.test(error)) return "The disk is full.";
  return sayError(error) || "The computer it is on did not answer.";
}

async function ask(home: FileHome, channel: string, data: object): Promise<Reply> {
  if (home.is === "lost" || (home.is === "away" && !home.ssh && !getRemoteConnection(home.sessionId))) {
    return { success: false, error: "The computer this file is on is not connected." };
  }
  try {
    const { sessionId, ssh } = home.is === "away" ? home : {};
    return await window.electron.ipcRenderer.invoke(channel, { ...data, sessionId, ssh });
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

interface Shown extends OpenFile {
  /** How often it was read. A text that comes with a new number is not from the editor. */
  round: number;
}

export function useFile(sessionId: string, filePath: string, home: FileHome) {
  const [file, setFile] = useState<Shown | null>(() => {
    const draft = getDraft(sessionId);
    return draft ? { ...draft, round: 0 } : null;
  });
  const [problem, setProblem] = useState<{ text: string; again: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);

  const update = useCallback(
    (next: Shown) => {
      keepDraft(sessionId, filePath, next);
      setFile(next);
    },
    [sessionId, filePath],
  );

  const load = async () => {
    const reply = await ask(home, IPC.FILE_READ, { filePath });
    const next = reply.success ? readText(reply.content ?? "") : null;
    setTrouble(null);
    setProblem(next ? null : { text: reply.success ? "This is not a text file." : reason(reply.error, "open"), again: !reply.success });
    if (next) update({ ...next, round: (file?.round ?? 0) + 1 });
  };

  /** Somebody else may have written it. What is typed and not saved stays, and saving asks. */
  const look = async () => {
    if (!file) return void (problem?.again && load());
    if (file.text !== file.saved || saving) return;
    const reply = await ask(home, IPC.FILE_READ, { filePath });
    const next = reply.success ? readText(reply.content ?? "") : null;
    if (next) setFile((f) => (f && f.text === f.saved && f.saved !== next.saved ? { ...next, round: f.round + 1 } : f));
  };

  const reachable = home.is !== "lost";
  const open = !!file;
  useEffect(() => {
    if (!open && reachable) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reachable, filePath]);

  const modified = !!file && file.text !== file.saved;

  const save = async (overwrite = false) => {
    if (!file || !modified || saving) return;
    setSaving(true);
    setTrouble(null);
    const written = file.text;
    try {
      const now = overwrite ? null : await ask(home, IPC.FILE_READ, { filePath });
      if (now?.success && readText(now.content ?? "")?.text !== file.saved) return setTrouble({ is: "changed" });
      const reply = await ask(home, IPC.FILE_WRITE, { filePath, content: writeText(file) });
      if (!reply.success) return setTrouble({ is: "failed", text: reason(reply.error) });
      setFile((f) => {
        const next = { ...f!, saved: written };
        keepDraft(sessionId, filePath, next);
        return next;
      });
    } finally {
      setSaving(false);
    }
  };

  return {
    text: file?.text ?? null,
    round: file?.round ?? 0,
    problem,
    trouble,
    modified,
    saving,
    load,
    look,
    save,
    edit: (text: string) => file && update({ ...file, text }),
  };
}
