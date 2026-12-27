import { memo, useLayoutEffect, useMemo, useRef } from "react";
import type { Tokens } from "marked";
import { blockHtml, closeEnds, readAnswer, type Block } from "../answerText";
import { shellSnippet, snapshot } from "../assistant";
import { inkIn } from "../ink";
import { useFileLinks } from "../fileLinks";
import { followLink } from "../links";
import { MadeLine } from "../../changes/components/MadeLine";
import type { Row } from "../../changes/requests";
import { useThread } from "../threadContext";
import type { AnswerItem } from "../threadModel";
import { CopyIcon, CopyText, Field } from "./ThreadParts";

const holdsCode = (list: Tokens.List): boolean =>
  list.items.some((item) => item.tokens.some((t) => t.type === "code" || (t.type === "list" && holdsCode(t as Tokens.List))));

function Words({ block, growing }: { block: Block; growing: boolean }) {
  const html = blockHtml(block);
  const words = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (growing) inkIn(words.current!);
  }, [html, growing]);
  return <div ref={words} className="answer-block" data-type={block.type} dangerouslySetInnerHTML={{ __html: html }} />;
}

interface AnswerBlockProps {
  block: Block;
  links: number;
  /** More of the text is on its way, so what is new comes in softly. */
  growing: boolean;
}

export const AnswerBlock = memo(
  function AnswerBlock({ block, growing }: AnswerBlockProps) {
    if (block.type === "code") {
      const lines = (block.text as string).split("\n");
      return (
        <Field tools={<CopyIcon text={() => block.text} />}>
          {growing ? lines.map((line, i) => <span key={i} className="ink">{i ? `\n${line}` : line}</span>) : block.text}
        </Field>
      );
    }
    if (block.type === "list" && holdsCode(block as Tokens.List)) {
      const { ordered, start, items } = block as Tokens.List;
      const List = ordered ? "ol" : "ul";
      return (
        <List start={ordered && start ? start : undefined}>
          {items.map((item, i) => (
            <li key={i}>
              {item.tokens.filter((t) => t.type !== "space").map((token, n) => <AnswerBlock key={n} block={token} links={0} growing={growing} />)}
            </li>
          ))}
        </List>
      );
    }
    return <Words block={block} growing={growing} />;
  },
  (before, next) => before.block.raw === next.block.raw && before.block.type === next.block.type && before.links === next.links,
);

function AnswerTools({ text, plan }: { text: string; plan: boolean }) {
  const { put, agent } = useThread();
  // An agent in the terminal would take a command for a message.
  const command = !agent && shellSnippet(text);
  return (
    <div className="answer-tools" data-plan={plan || undefined}>
      {plan && (
        <button
          type="button"
          className="quiet-button"
          onClick={() => put("Implement the proposed plan and verify the result.", { mode: "agent", attachment: snapshot("Plan", text) })}
        >
          Do this
        </button>
      )}
      <CopyText text={() => text} />
      {command && !plan && (
        <button type="button" className="quiet-button" onClick={() => put(command)}>Put in the box</button>
      )}
    </div>
  );
}

interface AnswerTextProps {
  text: string;
  growing?: boolean;
  sessionId: string;
  isSsh?: boolean;
  cwd?: string;
}

/** What an agent says, with its formatting, its code, and links to the pages and files that it names. */
export function AnswerText({ text, growing = false, sessionId, isSsh = false, cwd }: AnswerTextProps) {
  const words = useRef<HTMLDivElement>(null);
  useFileLinks(words, { text, growing, sessionId, isSsh, cwd });
  const { blocks, links } = useMemo(() => readAnswer(growing ? closeEnds(text) : text), [text, growing]);
  return (
    <div ref={words} className="answer-text" onClick={(e) => followLink(e, { sessionId, isSsh, cwd })}>
      {blocks.map((block, i) => <AnswerBlock key={i} block={block} links={links} growing={growing} />)}
    </div>
  );
}

function Said(what: Pick<AnswerTextProps, "text" | "growing" | "cwd">) {
  const { sessionId, isSsh } = useThread();
  return <AnswerText {...what} sessionId={sessionId} isSsh={isSsh} />;
}

/** What it says between two steps. */
export const ThreadMessage = memo(function ThreadMessage({ text, cwd }: { text: string; cwd?: string }) {
  return <div className="thread-message"><Said text={text} cwd={cwd} /></div>;
});

export const ThreadAnswer = memo(function ThreadAnswer({ item, cwd, made }: { item: AnswerItem; cwd?: string; made?: Row | null }) {
  const { sessionId } = useThread();
  const { text, growing, plan } = item;
  const tools = !growing && <AnswerTools text={text} plan={plan} />;
  return (
    <div className="answer" data-growing={growing || undefined}>
      <Said text={text} growing={growing} cwd={cwd} />
      {made && !growing ? <MadeLine sessionId={sessionId} row={made}>{tools}</MadeLine> : tools}
    </div>
  );
});
