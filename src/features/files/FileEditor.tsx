import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import CodeMirror, { EditorView, ExternalChange, Transaction } from "@uiw/react-codemirror";
import { useHandler } from "../../hooks/useHandler";
import { EDITOR_REVEAL_EVENT, takeEditorReveal } from "../../services/editorReveal";
import { editorLook } from "./editorLook";
import { differences } from "./differences";
import { languageOf } from "./language";

const SETUP = { autocompletion: false, syntaxHighlighting: false };

function revealLine(view: EditorView, line: number) {
  const { doc } = view.state;
  const { from } = doc.line(Math.min(Math.max(1, line), doc.lines));
  view.dispatch({ selection: { anchor: from }, effects: EditorView.scrollIntoView(from, { y: "center" }) });
  view.focus();
}

interface FileEditorProps {
  filePath: string;
  text: string;
  /** Changes with every text that was read, and not with what is typed. */
  round: number;
  onChange: (text: string) => void;
}

export function FileEditor({ filePath, text, round, onChange }: FileEditorProps) {
  const view = useRef<EditorView | null>(null);
  const extensions = useMemo(() => [editorLook, languageOf(filePath)], [filePath]);
  // With a new function on every key the editor would set itself up again each time.
  const change = useHandler(onChange);

  // The component only gets the first text. With each one it would put an older one back when it falls behind the
  // keys, and lose the place when a new one was read.
  const [first] = useState(text);
  useLayoutEffect(() => {
    if (!view.current) return;
    const changes = differences(view.current.state.doc.toString(), text);
    if (changes.length) view.current.dispatch({ changes, annotations: [ExternalChange.of(true), Transaction.addToHistory.of(false)] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round]);

  // Clicking file:line jumps there when the file is already open.
  useEffect(() => {
    const onReveal = (e: Event) => {
      const { detail } = e as CustomEvent<{ filePath?: string; line?: number }>;
      if (detail?.filePath !== filePath || !detail.line || !view.current) return;
      takeEditorReveal(filePath);
      revealLine(view.current, detail.line);
    };
    window.addEventListener(EDITOR_REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(EDITOR_REVEAL_EVENT, onReveal);
  }, [filePath]);

  return (
    <CodeMirror
      className="file-text"
      value={first}
      theme="none"
      height="100%"
      basicSetup={SETUP}
      extensions={extensions}
      onChange={change}
      onCreateEditor={(created) => {
        view.current = created;
        const line = takeEditorReveal(filePath);
        if (line) revealLine(created, line);
      }}
    />
  );
}
