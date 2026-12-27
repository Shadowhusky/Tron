import { memo, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { FileText } from "lucide-react";
import { FileName } from "../../../components/ui/FileName";
import { useUnfold } from "../../../hooks/useUnfold";
import { fadeAway } from "../../../utils/glide";
import { openFile, openPage } from "../links";
import { copyText, readOutput } from "../stepOutput";
import { isCommand } from "../stepText";
import { useThread } from "../threadContext";
import type { StepRow } from "../threadModel";
import { Countdown, CopyIcon, Elapsed, Field, Mark } from "./ThreadParts";
import { ThreadPictures } from "./ThreadPictures";
import { useSubtitle } from "../useSubtitle";
import { Subtitle, WholeThought } from "./ThreadThought";

const FILES = new Set(["read", "see", "write", "edit", "list"]);
/** So many lines can be seen, and a few more are kept above them while they move up. */
const [SEEN, KEPT] = [3, 12];

/** The end of a file while it is written. Each line has its place, so all of them go up together and none jumps. */
function Lines({ text }: { text: string }) {
  const lines = text.replace(/\n$/, "").split("\n");
  const from = Math.max(0, lines.length - KEPT);
  const sheet = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = sheet.current!;
    return () => fadeAway(el, el.closest(".step"));
  }, []);
  return (
    <div ref={sheet} className="step-lines" aria-hidden>
      <div style={{ "--up": Math.max(0, lines.length - SEEN) } as CSSProperties}>
        {lines.slice(from).map((line, i) => <code key={from + i} style={{ "--at": from + i } as CSSProperties}>{line}</code>)}
      </div>
    </div>
  );
}

function Output({ row, cut, cwd }: { row: StepRow; cut: boolean; cwd?: string }) {
  const { sessionId, isSsh } = useThread();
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
          onClick={(e) => void openFile(deed.subject, e, { sessionId, isSsh, cwd })}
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
    <Field tools={tools} end={isCommand(deed)}>
      {output.command && <b>{output.command}{output.text && "\n\n"}</b>}
      {output.text}
    </Field>
  );
}

interface ThreadStepProps {
  row: StepRow;
  cwd?: string;
  /** Where somebody can do something about it, and what. */
  act?: string;
  onAct?: () => void;
}

export const ThreadStep = memo(function ThreadStep({ row, cwd, act, onAct }: ThreadStepProps) {
  const { sessionId, isSsh, hold, wholeThoughts, setWholeThoughts } = useThread();
  const [choice, setChoice] = useState<boolean | null>(null);
  // Once a row has opened by itself it stays open, whatever comes after it.
  const [opened, setOpened] = useState(row.startsOpen);
  if (row.startsOpen && !opened) setOpened(true);
  const [cut, setCut] = useState(false);

  const { state, deed } = row;
  // A row that thinks can be opened from its first moment on, so it does not turn into a button in front of somebody.
  const opens = row.hasOutput || row.thinks || !!row.thought;
  const live = state === "running";
  const thinking = live && row.thinks;
  // Whoever opens a thought while it grows wants to read along, also the next ones.
  const open = thinking ? wholeThoughts : opens && (choice ?? opened);
  const { shown, headline } = useSubtitle(thinking ? row.thought : null);
  const name = headline || row.name;
  const file = FILES.has(deed.kind) && deed.outcome !== "failed" && !deed.subject.includes(", ");
  const page = deed.kind === "page";

  const { row: line, body, prepare } = useUnfold();
  const press = (e: MouseEvent<HTMLElement>) => {
    if (opens) {
      if (!open) prepare();
      if (thinking) return setWholeThoughts(!open);
      if (!open) {
        setCut([...e.currentTarget.querySelectorAll(".step-name, .file-name > span")].some((part) => part.scrollWidth > part.clientWidth));
        hold();
      }
      setChoice(!open);
    } else if (file) void openFile(deed.subject, e, { sessionId, isSsh, cwd });
    else openPage(deed.subject, e, sessionId);
  };
  const label = (
    <>
      <Mark state={state} />
      <span key={`${row.verb} ${row.folder}${name}`} className="step-label">
        {row.verb && <span>{row.verb}&nbsp;</span>}
        {row.folder && <span className="step-folder"><bdi>{row.folder}</bdi></span>}
        <span className="step-name">{file ? <FileName name={name} /> : name}</span>
      </span>
      {!act && (
        <span className="step-result">
          {!live ? row.result : row.nextCheck ? <Countdown key={row.nextCheck} ms={row.nextCheck} /> : <Elapsed since={row.since} />}
        </span>
      )}
    </>
  );

  return (
    <div ref={line} className="step" data-state={state} data-open={open || undefined}>
      <div className="step-row">
        {opens || ((file || page) && !live && state !== "waiting") ? (
          <button type="button" className="step-line" title={row.full || row.folder + name} aria-expanded={opens ? open : undefined} onClick={press}>{label}</button>
        ) : (
          <div className="step-line" title={row.full || row.folder + name}>{label}</div>
        )}
        {act && <button type="button" className="quiet-button" onClick={onAct}>{act}</button>}
      </div>
      {open && (
        <div ref={body} className="step-body" data-peek={choice === null || undefined}>
          {row.thought && (choice || !row.hasOutput) && <WholeThought text={row.thought} growing={thinking} />}
          {row.thinks && !row.thought && <p className="step-none">Nothing to read yet. Some models keep this to themselves.</p>}
          {row.source?.payload?.images && <ThreadPictures images={row.source.payload.images} />}
          {row.hasOutput && <Output row={row} cut={cut} cwd={cwd} />}
        </div>
      )}
      {live && !open && (row.tail ? <Lines text={row.tail} /> : row.thinks && <Subtitle shown={shown} />)}
    </div>
  );
});
