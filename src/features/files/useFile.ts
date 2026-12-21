import { useCallback, useEffect, useState } from "react";
import { IPC } from "../../constants/ipc";
import { useLayout } from "../../contexts/LayoutContext";
import { getDraft, keepDraft, type OpenFile } from "../../services/drafts";
import { getRemoteConnection } from "../../services/remote-bridge";
import type { FileHome } from "./fileHome";
import { readText, writeText } from "./fileText";

interface Reply {
  success: boolean;
  content?: string;
  error?: string;
}

/** Why the last save did not happen. */
export type Trouble = { is: "changed" } | { is: "failed"; text: string };

function reason(error = ""): string {
  if (/EACCES|EPERM|permission denied/i.test(error)) return "You are not allowed to change this file.";
  if (/EROFS/.test(error)) return "This disk cannot be written to.";
  if (/ENOSPC/.test(error)) return "The disk is full.";
  return error || "The computer it is on did not answer.";
}

async function ask(home: FileHome, channel: string, data: object): Promise<Reply> {
  try {
    if (home.is === "here") return await window.electron.ipcRenderer.invoke(channel, data);
    const connection = home.is === "away" ? getRemoteConnection(home.sessionId) : null;
    if (connection) return await connection.invoke(channel, data);
    return { success: false, error: "The computer this file is on is not connected." };
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export function useFile(sessionId: string, filePath: string, home: FileHome) {
  const { sessions } = useLayout();
  const [file, setFile] = useState<OpenFile | null>(() => getDraft(sessionId) ?? null);
  const [problem, setProblem] = useState<{ text: string; again: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [trouble, setTrouble] = useState<Trouble | null>(null);

  const update = useCallback(
    (next: OpenFile) => {
      keepDraft(sessionId, filePath, next);
      setFile(next);
    },
    [sessionId, filePath],
  );

  const load = async () => {
    const reply = await ask(home, IPC.FILE_READ, { filePath });
    const next = reply.success ? readText(reply.content ?? "") : null;
    setTrouble(null);
    setProblem(next ? null : { text: reply.success ? "This is not a text file." : reason(reply.error), again: !reply.success });
    if (next) update(next);
  };

  const reachable = home.is === "here" || (home.is === "away" && sessions.get(home.sessionId)?.disconnected == null);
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
    problem,
    trouble,
    modified,
    saving,
    load,
    save,
    edit: (text: string) => file && update({ ...file, text }),
  };
}
