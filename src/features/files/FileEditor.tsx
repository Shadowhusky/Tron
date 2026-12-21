import { useEffect, useMemo, useRef } from "react";
import CodeMirror, { EditorView } from "@uiw/react-codemirror";
import { EDITOR_REVEAL_EVENT, takeEditorReveal } from "../../services/editorReveal";
import { editorLook } from "./editorLook";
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
  onChange: (text: string) => void;
}

export function FileEditor({ filePath, text, onChange }: FileEditorProps) {
  const view = useRef<EditorView | null>(null);
  const extensions = useMemo(() => [editorLook, languageOf(filePath)], [filePath]);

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
      value={text}
      theme="none"
      height="100%"
      basicSetup={SETUP}
      extensions={extensions}
      onChange={onChange}
      onCreateEditor={(created) => {
        view.current = created;
        const line = takeEditorReveal(filePath);
        if (line) revealLine(created, line);
      }}
    />
  );
}
