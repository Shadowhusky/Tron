import { syntaxHighlighting } from "@codemirror/language";
import { classHighlighter } from "@lezer/highlight";
import { EditorState, EditorView, type Extension } from "@uiw/react-codemirror";

/** The colours of the code itself are in files.css, as classes. */
export const editorLook: Extension = [
  syntaxHighlighting(classHighlighter),
  EditorState.phrases.of({
    next: "Next",
    previous: "Previous",
    all: "All",
    "match case": "Match case",
    "by word": "Whole words",
    regexp: "Pattern",
    replace: "Replace",
    "replace all": "Replace all",
  }),
  EditorView.theme({
    "&": { height: "100%", color: "var(--ink)", backgroundColor: "transparent" },
    "&.cm-focused": { outline: "none" },
    ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.6" },
    ".cm-content": { padding: "4px 0 calc(40px + var(--home))", caretColor: "var(--ink)" },
    ".cm-line": { padding: "0 var(--inset) 0 8px" },
    ".cm-cursor, .cm-dropCursor": { borderLeft: "2px solid var(--ink)" },
    ".cm-gutters": { border: "none", backgroundColor: "var(--bg)", color: "var(--ink-3)" },
    ".cm-lineNumbers .cm-gutterElement": { minWidth: "44px", padding: "0 4px 0 12px" },
    ".cm-foldGutter .cm-gutterElement": { width: "14px", textAlign: "center" },
    ".cm-activeLine": { backgroundColor: "var(--hover)" },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--ink)" },
    ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": {
      backgroundColor: "color-mix(in srgb, var(--ink) 17%, transparent)",
    },
    ".cm-selectionMatch": { backgroundColor: "color-mix(in srgb, var(--ink) 10%, transparent)" },
    "&.cm-focused .cm-matchingBracket, .cm-matchingBracket": {
      backgroundColor: "var(--press)",
      outline: "1px solid var(--hair)",
    },
    "&.cm-focused .cm-nonmatchingBracket, .cm-nonmatchingBracket": { backgroundColor: "transparent", color: "var(--danger)" },
    ".cm-foldPlaceholder": { border: "none", borderRadius: "4px", padding: "0 5px", backgroundColor: "var(--press)", color: "var(--ink-2)" },
    ".cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--line) 26%, transparent)" },
    ".cm-searchMatch-selected": { backgroundColor: "color-mix(in srgb, var(--line) 55%, transparent)" },
  }),
];
