import { useRef, useState } from "react";
import { useNear } from "../useNear";

interface EarlierProps {
  /** What came last is there, and nothing of it out of sight. */
  isDrawn: boolean;
  hides: boolean;
  onNear?: () => Promise<void>;
}

/** Above the first request that has been read of a long conversation. What was said before comes by itself on the way up. */
export function Earlier({ isDrawn, hides, onNear }: EarlierProps) {
  const line = useRef<HTMLParagraphElement>(null);
  const [had, setHad] = useState(false);
  if (onNear && !had) setHad(true);
  useNear(line, "above", had && isDrawn && !hides, onNear);
  return had && <p ref={line} className="thread-earlier">{hides ? "\u00a0" : onNear || !isDrawn ? "Reading what was said before…" : "The conversation begins here."}</p>;
}
