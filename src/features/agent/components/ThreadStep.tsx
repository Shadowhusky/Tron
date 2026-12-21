import { memo, useMemo, useState, type MouseEvent } from "react";
import { FileText } from "lucide-react";
import { openFile, openPage } from "../links";
import { copyText, readOutput } from "../stepOutput";
import { useThread } from "../threadContext";
import type { StepRow } from "../threadModel";
import { Countdown, CopyIcon, Elapsed, Field, Mark } from "./ThreadParts";

const FILES = new Set(["read", "write", "edit", "list"]);
const TAIL = 800;

/** The part of a growing text that can be seen. It moves on in large steps so its lines don't wrap anew each time. */
function lastPart(text: string): string {
  const cut = Math.max(0, Math.floor(text.length / TAIL) - 1) * TAIL;
  return cut ? text.slice(cut).replace(/^\S*\s/, "") : text;
}

function Tail({ text, code }: { text: string; code: boolean }) {
  return (
    <div className="step-tail" data-code={code || undefined} aria-hidden>
      <p>{lastPart(code ? text : text.replace(/\n{2,}/g, "\n"))}</p>
    </div>
  );
}

function Output({ row, cut, cwd }: { row: StepRow; cut: boolean; cwd?: string }) {
  const { sessionId } = useThread();
  const { source, deed } = row;
  const shortened = cut || !!row.full;
  const output = useMemo(() => source && readOutput(source, deed, shortened), [source, deed, shortened]);
  if (!output) return null;

  if (output.kind === "pages") {
    return (
      <ul className="step-pages">
        {output.pages.map((page) => (
          <li key={page.url}>
            <a href={page.url} onClick={(e) => { e.preventDefault(); openPage(page.url, e, sessionId); }}>{page.title || page.url}</a>
            {page.snippet && <p>{page.snippet}</p>}
          </li>
        ))}
      </ul>
    );
  }
  const tools = (
    <>
      {FILES.has(deed.kind) && (
        <button
          type="button"
          className="icon-button"
          aria-label="Open the file"
          title="Open the file"
          onClick={(e) => void openFile(deed.subject, e, sessionId, cwd)}
        >
          <FileText />
        </button>
      )}
      <CopyIcon text={() => copyText(output)} />
    </>
  );
  if (output.kind === "diff") {
    return (
      <Field tools={tools}>
        {output.lines.map((line, i) => (
          <span key={i} className="diff-line" data-sign={line.sign}>
            <i>{line.sign === "-" ? "−" : line.sign}</i>
            <span>{line.text || " "}</span>
          </span>
        ))}
      </Field>
    );
  }
  if (!output.text && !output.command) return null;
  return (
    <Field tools={tools} end={deed.kind === "run"}>
      {output.command && <b>{output.command}{output.text && "\n\n"}</b>}
      {output.text}
    </Field>
  );
}

interface ThreadStepProps {
  row: StepRow;
  cwd?: string;
  /** The terminal seems to wait for the person. Lets the agent go on. */
  onContinue?: () => void;
}

export const ThreadStep = memo(function ThreadStep({ row, cwd, onContinue }: ThreadStepProps) {
  const { sessionId, hold } = useThread();
  const [choice, setChoice] = useState<boolean | null>(null);
  // Once a row has opened by itself it stays open, whatever comes after it.
  const [opened, setOpened] = useState(row.startsOpen);
  if (row.startsOpen && !opened) setOpened(true);
  const [cut, setCut] = useState(false);

  const { state, deed } = row;
  const opens = row.hasOutput || !!row.thought;
  const open = opens && (choice ?? opened);
  const live = state === "running";
  const file = FILES.has(deed.kind) && deed.outcome !== "failed" && !deed.subject.includes(", ");
  const page = deed.kind === "page";

  const press = (e: MouseEvent<HTMLElement>) => {
    if (opens) {
      if (!open) {
        const name = e.currentTarget.querySelector(".step-name");
        setCut(!!name && name.scrollWidth > name.clientWidth);
        hold();
      }
      setChoice(!open);
    } else if (file) void openFile(deed.subject, e, sessionId, cwd);
    else openPage(deed.subject, e, sessionId);
  };
  const label = (
    <>
      <Mark state={state} />
      <span className="step-label" title={row.full || row.folder + row.name}>
        {row.verb && <span>{row.verb}&nbsp;</span>}
        {row.folder && <span className="step-folder"><bdi>{row.folder}</bdi></span>}
        <span className="step-name">{row.name}</span>
      </span>
      {!onContinue && (
        <span className="step-result">
          {!live ? row.result : row.nextCheck ? <Countdown key={row.nextCheck} ms={row.nextCheck} /> : <Elapsed since={row.since} />}
        </span>
      )}
    </>
  );

  return (
    <div className="step" data-state={state} data-open={open || undefined}>
      <div className="step-row">
        {opens || ((file || page) && !live && state !== "waiting") ? (
          <button type="button" className="step-line" aria-expanded={opens ? open : undefined} onClick={press}>{label}</button>
        ) : (
          <div className="step-line">{label}</div>
        )}
        {onContinue && <button type="button" className="quiet-button" onClick={onContinue}>Continue</button>}
      </div>
      {open && (
        <div className="step-body" data-peek={choice === null || undefined}>
          {row.thought && (choice || !row.hasOutput) && <div className="step-thought"><p>{row.thought}</p></div>}
          {row.hasOutput && <Output row={row} cut={cut} cwd={cwd} />}
        </div>
      )}
      {live && !open && row.tail && <Tail text={row.tail} code={row.code} />}
    </div>
  );
});
