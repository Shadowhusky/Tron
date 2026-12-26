import { useMemo, type MouseEvent } from "react";
import own from "../../../build/release-notes.md?raw";
import { openUrlExternally } from "../../services/portForwards";
import { blockHtml, readAnswer } from "../agent/answerText";

/** What is new in this version, or the text of another one. */
export default function Notes({ text = own }: { text?: string }) {
  const { blocks } = useMemo(() => readAnswer(text), [text]);
  const follow = (e: MouseEvent) => {
    const href = (e.target as Element).closest("a")?.getAttribute("href");
    if (!href) return;
    e.preventDefault();
    openUrlExternally(href);
  };
  return (
    <div className="update-notes answer-text" tabIndex={0} aria-label="What is new" onClick={follow}>
      {blocks.map((block, i) => <div key={i} dangerouslySetInnerHTML={{ __html: blockHtml(block) }} />)}
    </div>
  );
}
