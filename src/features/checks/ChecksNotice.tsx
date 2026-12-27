import type { Followed } from "../../../shared/checks.cjs";
import { useLayout } from "../../contexts/LayoutContext";
import { putAway } from "../../services/checks";
import { Notice } from "../../components/layout/Notice";
import { useFixChecks } from "./useChecks";

/** Checks have failed in a session where no box says so. */
export function ChecksNotice({ followed, name }: { followed: Followed; name?: string }) {
  const { revealSession, sessions } = useLayout();
  const { isReading, fixFollowed } = useFixChecks(followed.sessionId);
  const { sessionId, says, branch } = followed;
  return (
    <Notice name={name ?? branch} text={isReading ? "Reading the logs" : says} kind="failed" onOpen={sessions.has(sessionId) ? () => revealSession(sessionId) : undefined} onDismiss={() => putAway(followed)}>
      <button type="button" className="button" data-kind="ghost" disabled={isReading} onClick={() => void fixFollowed(followed)}>Fix</button>
    </Notice>
  );
}
