import { cpp } from "@codemirror/lang-cpp";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { EditorView, type Extension } from "@uiw/react-codemirror";

const LANGUAGES: [RegExp, () => Extension][] = [
  [/^[mc]?js$/, () => javascript()],
  [/^jsx$/, () => javascript({ jsx: true })],
  [/^[mc]?ts$/, () => javascript({ typescript: true })],
  [/^tsx$/, () => javascript({ jsx: true, typescript: true })],
  [/^pyw?$/, () => python()],
  [/^jsonc?$/, () => json()],
  [/^(c|h|cc|cpp|cxx|hpp|hxx)$/, () => cpp()],
  [/^(html?|svg|xml)$/, () => html()],
  [/^(css|scss|less)$/, () => css()],
  [/^mdx?$/, () => markdown()],
  [/^rs$/, () => rust()],
  [/^java$/, () => java()],
];

/** Colours for the language of a file. Prose wraps, code does not. */
export function languageOf(filePath: string): Extension[] {
  const ending = filePath.split(".").pop()?.toLowerCase() ?? "";
  const language = LANGUAGES.find(([endings]) => endings.test(ending))?.[1]();
  return [language ?? [], /^(mdx?|txt|log)$/.test(ending) ? EditorView.lineWrapping : []];
}
