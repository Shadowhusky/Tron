import { memo, useMemo, useState } from "react";
import type { Tokens } from "marked";
import { blockHtml, closeEnds, readAnswer, type Block } from "../answerText";
import { shellSnippet, snapshot } from "../assistant";
import { linkifyPaths } from "../linkifyPaths";
import { followLink } from "../links";
import { MadeLine } from "../../changes/components/MadeLine";
import type { Row } from "../../changes/requests";
import { useThread } from "../threadContext";
import type { AnswerItem } from "../threadModel";
import { CopyIcon, CopyText, Field, Mark } from "./ThreadParts";

const holdsCode = (list: Tokens.List): boolean =>
  list.items.some((item) => item.tokens.some((t) => t.type === "code" || (t.type === "list" && holdsCode(t as Tokens.List))));

const AnswerBlock = memo(
  function AnswerBlock({ block }: { block: Block; links: number }) {
    if (block.type === "code") {
      return <Field tools={<CopyIcon text={() => block.text} />}>{block.text}</Field>;
    }
    if (block.type === "list" && holdsCode(block as Tokens.List)) {
      const { ordered, start, items } = block as Tokens.List;
      const List = ordered ? "ol" : "ul";
      return (
        <List start={ordered && start ? start : undefined}>
          {items.map((item, i) => (
            <li key={i}>
              {item.tokens.filter((t) => t.type !== "space").map((token, n) => <AnswerBlock key={n} block={token} links={0} />)}
            </li>
          ))}
        </List>
      );
    }
    return <div className="answer-block" data-type={block.type} dangerouslySetInnerHTML={{ __html: blockHtml(block) }} />;
  },
  (before, next) => before.block.raw === next.block.raw && before.block.type === next.block.type && before.links === next.links,
);

function AnswerTools({ text, plan }: { text: string; plan: boolean }) {
  const { put } = useThread();
  const command = shellSnippet(text);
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

function Thought({ text }: { text: string }) {
  const { hold } = useThread();
  const [open, setOpen] = useState(false);
  return (
    <div className="step" data-state="quiet" data-open={open || undefined}>
      <div className="step-row">
        <button type="button" className="step-line" aria-expanded={open} onClick={() => { if (!open) hold(); setOpen(!open); }}>
          <Mark state="quiet" />
          <span className="step-label"><span className="step-name">Thought about it</span></span>
        </button>
      </div>
      {open && <div className="step-body"><div className="step-thought"><p>{text}</p></div></div>}
    </div>
  );
}

export const ThreadAnswer = memo(function ThreadAnswer({ item, cwd, made }: { item: AnswerItem; cwd?: string; made?: Row | null }) {
  const { sessionId } = useThread();
  const { text, growing, plan, thought } = item;
  const tools = !growing && <AnswerTools text={text} plan={plan} />;
  const { blocks, links } = useMemo(() => readAnswer(growing ? closeEnds(text) : linkifyPaths(text)), [text, growing]);
  return (
    <>
      {thought && <Thought text={thought} />}
      <div className="answer" data-growing={growing || undefined}>
        <div className="answer-text" onClick={(e) => followLink(e, sessionId, cwd)}>
          {blocks.map((block, i) => <AnswerBlock key={i} block={block} links={links} />)}
        </div>
        {made && !growing ? <MadeLine sessionId={sessionId} row={made}>{tools}</MadeLine> : tools}
      </div>
    </>
  );
});
