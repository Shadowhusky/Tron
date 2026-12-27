import { useMemo, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import type changes from "../../../../shared/changes.cjs";
import { Menu, MenuItem } from "../../../components/ui/Menu";
import { useAgent } from "../../../contexts/AgentContext";
import type { AgentStep } from "../../../types";
import { sayAmount } from "../madeText";
import { useReading } from "../reading";
import { chooseScope, useChanges, type Scope } from "../sheet";
import { ChangesList } from "./ChangesList";
import { fadesOut } from "../../../utils/glide";

interface ChangesSheetProps {
  sessionId: string;
  /** Reads again while it is on screen. */
  live: boolean;
  onClose: () => void;
  /** Lines were marked, so the box takes the comment. */
  onMarked: () => void;
  /** Puts a text in the box. */
  onUse: (text: string) => void;
}

function lastRequest(thread: AgentStep[]): string | undefined {
  for (let i = thread.length - 1; i >= 0; i--) {
    const id = thread[i].payload?.request;
    if (typeof id === "string") return id;
  }
  return undefined;
}

function sayWhy(why: changes.Why, scope: Scope): string {
  if (why === "missing") return "Git is not installed where this session runs, so the changes cannot be read.";
  if (why === "slow") return "This folder takes too long to read.";
  if (why === "big") return "There are too many changes to show.";
  if (why !== "gone") return "The changes could not be read.";
  if (scope.against === "request") return "What this request did is no longer known.";
  return scope.against === "main" ? "There is no main branch to compare with." : "This folder is not in a git repository.";
}

function sayNothing(scope: Scope, main: string | null | undefined): string {
  if (scope.against === "request") return "This request changed no files.";
  return scope.against === "main" ? `Nothing differs from ${main ?? "main"}.` : "Nothing has changed since the last commit.";
}

function ScopeMenu({ sessionId, scope, main, last }: { sessionId: string; scope: Scope; main: string | null | undefined; last?: string }) {
  const against = `Against ${main ?? "main"}`;
  const label = scope.against === "commit" ? "Not committed" : scope.against === "main" ? against : scope.id === last ? "Last request" : "Earlier request";
  return (
    <Menu
      label="What to compare"
      trigger={
        <button type="button" className="changes-scope" data-testid="changes-scope" title="What to compare">
          <span>{label}</span>
          <ChevronDown aria-hidden />
        </button>
      }
    >
      <MenuItem checked={scope.against === "commit"} onSelect={() => chooseScope(sessionId, { against: "commit" })}>Not committed</MenuItem>
      <MenuItem checked={scope.against === "request" && scope.id === last} disabled={!last} onSelect={() => chooseScope(sessionId, { against: "request", id: last })}>
        Last request
      </MenuItem>
      <MenuItem checked={scope.against === "main"} disabled={main === null} onSelect={() => chooseScope(sessionId, { against: "main" })}>{against}</MenuItem>
    </Menu>
  );
}

/** What changed, file by file, in the place of the conversation. Lines are marked here, and comments typed in the box. */
export function ChangesSheet({ sessionId, live, onClose, onMarked, onUse }: ChangesSheetProps) {
  const { scope, notes } = useChanges(sessionId);
  const { agentThread } = useAgent(sessionId);
  const last = useMemo(() => lastRequest(agentThread), [agentThread]);
  const read = useReading(sessionId, scope, live);
  const [main, setMain] = useState<string | null>();
  if (read.reading && scope.against === "commit" && (read.reading.main ?? null) !== main) setMain(read.reading.main ?? null);
  const message = read.why ? sayWhy(read.why, scope) : read.reading && !read.reading.files.length && !notes.length ? sayNothing(scope, main) : null;

  return (
    <section ref={fadesOut} className="changes" aria-label="Changes" data-testid="changes">
      <header className="changes-head">
        <ScopeMenu sessionId={sessionId} scope={scope} main={main} last={last} />
        {read.reading && <span className="change-count">{sayAmount(read.reading)}</span>}
        <button type="button" className="icon-button" data-testid="changes-close" aria-label="Close" title="Close" onClick={onClose}>
          <X />
        </button>
      </header>
      <ChangesList sessionId={sessionId} read={read} live={live} message={message} onMarked={onMarked} onUse={onUse} />
    </section>
  );
}
