import { useImperativeHandle, type Ref } from "react";
import { X } from "lucide-react";
import type { Followed } from "../../../shared/checks.cjs";
import { putAway } from "../../services/checks";
import { openUrlExternally } from "../../services/portForwards";
import { ChecksSign } from "./ChecksSign";
import { useFixChecks } from "./useChecks";

export interface Fixer {
  fix: () => void;
}

/** In the box, when checks have failed for what was pushed from here. The key hands them on, or a button where the keys of a terminal stand in its place. */
export function ChecksCard({ ref, sessionId, followed }: { ref: Ref<Fixer>; sessionId: string; followed: Followed }) {
  const { says, failed, url } = followed;
  const { isReading, fixFollowed } = useFixChecks(sessionId);
  useImperativeHandle(ref, () => ({ fix: () => void fixFollowed(followed) }));
  return (
    <div className="two-cards checks-card" role="group" aria-label="Checks on GitHub" data-testid="checks-card">
      <button type="button" className="two-card" title="See them on GitHub" onClick={() => openUrlExternally(url)}>
        <ChecksSign state={isReading ? "runs" : "failed"} />
        <b>{says}</b>
        <span className="two-says">{isReading ? "Reading the logs" : failed.join(", ")}</span>
      </button>
      <button type="button" className="button" disabled={isReading} onClick={() => void fixFollowed(followed)}>Fix</button>
      <button type="button" className="icon-button" aria-label="Put it away" title="Put it away" onClick={() => putAway(followed)}>
        <X />
      </button>
    </div>
  );
}
