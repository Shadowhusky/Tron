import { useMemo, type MouseEvent } from "react";
import own from "../../../build/release-notes.md?raw";
import { openUrlExternally } from "../../services/portForwards";
import { blockHtml, readAnswer } from "../agent/answerText";
import { notesSince } from "./notesSince";

/** What is new in this version and in those before it, or in the `text` of another one. `had`: nothing older than that. */
export default function Notes({ text = own, had }: { text?: string; had?: string }) {
  const { blocks } = useMemo(() => readAnswer(notesSince(text, had)), [text, had]);
  const follow = (e: MouseEvent) => {
    const href = (e.target as Element).closest("a")?.getAttribute("href");
    if (!href) return;
    e.preventDefault();
    openUrlExternally(href);
  };
  return (
    <div className="news answer-text" onClick={follow}>
      {blocks.map((block, i) => <div key={i} dangerouslySetInnerHTML={{ __html: blockHtml(block) }} />)}
    </div>
  );
}
