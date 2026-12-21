import { useMemo, type KeyboardEvent } from "react";
import { ExternalLink } from "lucide-react";
import { IPC } from "../../constants/ipc";
import { useLayout } from "../../contexts/LayoutContext";
import { FileEditor } from "../../features/files/FileEditor";
import { fileHome } from "../../features/files/fileHome";
import { useFile } from "../../features/files/useFile";
import { usePageColour } from "../../features/pages/usePageColour";
import { useConfirm } from "../../hooks/useConfirm";
import { unsavedChanges } from "../../services/drafts";
import { leaves } from "../../utils/machines";
import { abbreviateHome, extractFilename, isElectronApp, isMacOS } from "../../utils/platform";
import { PaneHead } from "./PaneHead";

interface CodeEditorPaneProps {
  sessionId: string;
  filePath: string;
  /** The terminal it was opened from. */
  sourceSessionId?: string;
}

const NOTES = {
  ssh: {
    title: "Edit this file in its terminal",
    text: "Tron opens files on this computer and on your other Tron computers, but not over SSH.",
  },
  lost: { title: "The computer this file is on is not connected", text: "Open a session on it, then this file opens too." },
};

export default function CodeEditorPane({ sessionId, filePath, sourceSessionId }: CodeEditorPaneProps) {
  const { tabs, sessions, closePane, focusSession } = useLayout();
  const { confirm, dialog } = useConfirm();
  const colour = usePageColour(sessionId);
  const machine = tabs.flatMap((t) => leaves(t.root)).find((p) => p.sessionId === sessionId)?.machine;
  const home = useMemo(() => fileHome(machine, sourceSessionId, sessions), [machine, sourceSessionId, sessions]);
  const { text, problem, trouble, modified, saving, load, save, edit } = useFile(sessionId, filePath, home);

  const name = extractFilename(filePath);
  const folder = abbreviateHome(filePath.slice(0, -name.length - 1) || "/");
  const keys = isMacOS() ? "⌘S" : "Ctrl+S";

  const close = async () => {
    const lost = unsavedChanges([sessionId]);
    if (!lost || (await confirm("Close without saving?", lost))) closePane(sessionId);
  };

  // Before the editor's own keys, and before the browser offers to save the whole page.
  const onKeyDownCapture = (e: KeyboardEvent) => {
    const command = isMacOS() ? e.metaKey : e.ctrlKey;
    if (!command || e.shiftKey || e.altKey || e.key.toLowerCase() !== "s") return;
    e.preventDefault();
    e.stopPropagation();
    void save();
  };

  const note = home.is === "ssh" || home.is === "lost" ? NOTES[home.is] : problem && { title: `${name} could not be opened`, text: problem.text };

  return (
    <section
      className="pane page file"
      data-line={colour}
      aria-label={name}
      onKeyDownCapture={onKeyDownCapture}
      onMouseDownCapture={() => focusSession(sessionId)}
    >
      <PaneHead sessionId={sessionId} title={name} detail={<span className="file-folder" title={filePath}><bdi>{folder}</bdi></span>} onClose={() => void close()}>
        {text !== null && (
          <button
            type="button"
            className="head-button file-save"
            data-modified={modified || undefined}
            disabled={!modified || saving}
            title={modified ? `Save (${keys})` : undefined}
            onClick={() => void save()}
          >
            <span aria-live="polite">{saving ? "Saving" : modified ? "Save" : "Saved"}</span>
          </button>
        )}
        {home.is === "here" && isElectronApp() && (
          <button
            type="button"
            className="icon-button"
            aria-label="Open in another app"
            title="Open in another app"
            onClick={() => void window.electron.ipcRenderer.invoke(IPC.SHELL_OPEN_PATH, filePath)?.catch(() => {})}
          >
            <ExternalLink />
          </button>
        )}
      </PaneHead>
      <div className="page-body">
        {text !== null ? (
          <FileEditor filePath={filePath} text={text} onChange={edit} />
        ) : note ? (
          <div className="page-note" role="alert">
            <h3>{note.title}</h3>
            <p>{note.text}</p>
            {problem?.again && (
              <div>
                <button type="button" className="button" data-kind="primary" onClick={() => void load()}>Try again</button>
              </div>
            )}
          </div>
        ) : (
          <div className="page-note file-wait"><i className="spinner" aria-label="Opening" /></div>
        )}
        {trouble && (
          <div className="page-notice" role="alert">
            {trouble.is === "changed" ? (
              <>
                <span>Not saved. The file changed after you opened it.</span>
                <div>
                  <button type="button" className="button" data-kind="ghost" onClick={() => void load()}>Drop my changes</button>
                  <button type="button" className="button" data-kind="ghost" onClick={() => void save(true)}>Save mine</button>
                </div>
              </>
            ) : (
              <>
                <span>Not saved. {trouble.text}</span>
                <button type="button" className="button" data-kind="ghost" onClick={() => void save()}>Try again</button>
              </>
            )}
          </div>
        )}
      </div>
      {dialog}
    </section>
  );
}
