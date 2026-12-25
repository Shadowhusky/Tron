import { useMemo, useState } from "react";
import type { AgentStep } from "../../types";
import type { Theirs } from "./useTheirThread";

const lastAsked = (steps: AgentStep[]): number => steps.filter(({ step }) => step === "separator").at(-1)?.payload?.startedAt ?? 0;

/** Whose words the sheet shows: of the one who was asked last, until somebody chooses the other. While theirs are still read, that is not known. */
export function useWhose(own: AgentStep[], theirs: Theirs | null | undefined, working: boolean) {
  const asked = useMemo(() => lastAsked(own), [own]);
  const askedThem = theirs?.askedAt ?? 0;
  const last = Math.max(asked, askedThem);
  const [choice, setChoice] = useState({ after: 0, isOwn: false });
  const isOwn =
    !theirs ? theirs === null || working
    : choice.after === last ? choice.isOwn
    : asked > askedThem;
  return { isOwn, choose: (isOwn: boolean) => setChoice({ after: last, isOwn }) };
}
