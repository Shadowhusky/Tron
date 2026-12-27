import { memo, type CSSProperties, type ReactNode } from "react";
import { ChevronDown, Pencil, X } from "lucide-react";
import type changes from "../../../../shared/changes.cjs";
import { FileName } from "../../../components/ui/FileName";
import { sayAmount } from "../madeText";
import { labelOf, type GapRow, type Note, type Row } from "../rows";

export interface RowActions {
  fold: (path: string) => void;
  open: (gap: GapRow) => void;
  whole: (path: string) => void;
  edit: (note: Note) => void;
  remove: (id: string) => void;
}

interface ChangeRowProps {
  row: Row;
  index: number;
  /** Where it starts. The head of the file being read stands at the top instead, and moves up only when the next file pushes it. */
  top: number;
  stuck: boolean;
  digits: number;
  marked: boolean;
  /** Its field goes on in the line above, below, or both. */
  joins?: string;
  here: boolean;
  measure: (node: Element | null) => void;
  actions: RowActions;
  /** What stands above the files. */
  before?: ReactNode;
}

const sayLines = (n: number) => (n === 1 ? "1 more line" : `${n} more lines`);

function kindOf(file: changes.ChangedFile): string {
  if (file.kind === "A") return "new";
  if (file.kind === "D") return "deleted";
  if (file.kind === "R") return "moved";
  if (file.kind === "T") return "changed type";
  const [was, is] = file.modes;
  if (was !== is && is === "100755") return "now executable";
  if (was !== is && was === "100755") return "no longer executable";
  return "";
}

function PathLabel({ path }: { path: string }) {
  const at = path.lastIndexOf("/") + 1;
  return (
    <span className="step-label">
      {at > 0 && (
        <span className="step-folder">
          <bdi>{path.slice(0, at)}</bdi>
        </span>
      )}
      <span className="step-name"><FileName name={path.slice(at)} /></span>
    </span>
  );
}

function Quote({ note }: { note: Note }) {
  return (
    <span className="change-quote">
      {labelOf(note.path, note.lines)}
      {note.lines.slice(-3).map((line, i) => (
        <code key={i}>{`${line.sign === "-" ? "−" : line.sign}${line.text}`}</code>
      ))}
    </span>
  );
}

/** One row of the changes: the head of a file, a line, a gap, or a comment. */
export const ChangeRow = memo(function ChangeRow({ row, index, top, stuck, digits, marked, joins, here, measure, actions, before }: ChangeRowProps) {
  const style = { ...((!stuck || top) && { transform: `translateY(${top}px)` }), "--digits": digits } as CSSProperties;
  const own = { ref: measure, "data-index": index, "data-stuck": stuck || undefined, style };

  switch (row.kind) {
    case "file": {
      const kind = row.file ? kindOf(row.file) : "";
      return (
        <div {...own} className="change-file">
          <button type="button" className="change-name" aria-expanded={row.open} title={row.file?.from ? `Moved from ${row.file.from}` : row.path} onClick={() => actions.fold(row.path)}>
            <ChevronDown aria-hidden />
            <PathLabel path={row.path} />
            {kind && <span className="change-kind">{kind}</span>}
            {row.file && <span className="change-count">{sayAmount(row.file)}</span>}
          </button>
        </div>
      );
    }
    case "line": {
      const { sign, text, words } = row;
      return (
        <div {...own} className="change-line" data-sign={sign === " " ? undefined : sign} data-marked={marked || undefined} data-joins={joins} data-here={here || undefined} data-mark="">
          <i>{sign === "-" ? "" : row.is}</i>
          <b>{sign === "-" ? "−" : sign}</b>
          <span>
            {words ? (
              <>
                {text.slice(0, words[0])}
                <mark>{text.slice(words[0], words[1])}</mark>
                {text.slice(words[1])}
              </>
            ) : (
              text
            )}
          </span>
        </div>
      );
    }
    case "gap":
      return (
        <button {...own} type="button" className="change-gap" data-here={here || undefined} onClick={() => actions.open(row)}>
          {sayLines(row.count)}
        </button>
      );
    case "ask":
      return (
        <button {...own} type="button" className="change-gap" data-here={here || undefined} onClick={() => actions.whole(row.path)}>
          Show the lines of this file
        </button>
      );
    case "note":
      return (
        <div {...own} className="change-noted">
          <div className="change-note" data-gone={row.gone || undefined}>
            <p>
              {row.gone && <Quote note={row.note} />}
              {row.note.text}
            </p>
            <button type="button" aria-label="Edit" title="Edit" onClick={() => actions.edit(row.note)}>
              <Pencil aria-hidden />
            </button>
            <button type="button" aria-label="Remove" title="Remove" onClick={() => actions.remove(row.note.id)}>
              <X aria-hidden />
            </button>
          </div>
        </div>
      );
    case "end":
      return <div {...own} className="change-says" data-quiet="">No new line at the end of the file</div>;
    case "binary":
      return <div {...own} className="change-says">A file that is not text</div>;
    case "large":
      return <div {...own} className="change-says">Too large to show here</div>;
    case "space":
      return <div {...own} className="change-space" />;
    case "before":
      return <div {...own} className="change-before">{before}</div>;
  }
});
