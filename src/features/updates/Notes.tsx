import { useMemo, type MouseEvent } from "react";
import { openUrlExternally } from "../../services/portForwards";
import { blockHtml, readAnswer } from "../agent/answerText";

/** The text of a release. */
export default function Notes({ text }: { text: string }) {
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
