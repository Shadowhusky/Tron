import { useEffect, useReducer, useState } from "react";
import type { Followed, Log, State } from "../../../shared/checks.cjs";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { isBoxAway } from "../../hooks/useBoxPlace";
import { useHandler } from "../../hooks/useHandler";
import { subscribeBlocks } from "../../services/blocks";
import { logsOf, putAway, useFollowed } from "../../services/checks";
import { tellSession, type Told } from "../../services/tellSession";
import { useSummary } from "../changes/look";
import { useHearers } from "../pages/useHearers";

/** What was pushed last from the branch that this session is on. */
export function useChecksHere(sessionId: string): Followed | undefined {
  const summary = useSummary(sessionId);
  return useFollowed().find(({ top, branch }) => top === summary?.top && branch === summary.branch);
}

export const stateOf = ({ failed, isOver }: Followed): State => (failed.length ? "failed" : isOver ? "passed" : "runs");

/** The same when something has failed, for the session that has pushed it, or for all of them once that is closed. */
export function useFailedHere(sessionId: string): Followed | undefined {
  const { sessions } = useLayout();
  const here = useChecksHere(sessionId);
  return here?.failed.length && (here.sessionId === sessionId || !sessions.has(here.sessionId)) ? here : undefined;
}

/** What has failed where no box in sight says so. */
export function useUnseenFailures(onScreen: Set<string>): Followed[] {
  const { config } = useConfig();
  const failed = useFollowed().filter((one) => one.failed.length > 0);
  // The box steps aside when a program begins.
  const [, again] = useReducer((times: number) => times + 1, 0);
  const some = failed.length > 0;
  useEffect(() => (some ? subscribeBlocks(again) : undefined), [some]);
  return failed.filter(({ sessionId }) => !onScreen.has(sessionId) || isBoxAway(sessionId, config));
}

type Pushed = Pick<Followed, "says" | "branch" | "sha">;

/** Everything that an agent has to know to begin. */
export function composeFix({ says, branch, sha }: Pushed, logs: Log[]): Told {
  const list = logs.map(({ name, file, url }, i) => [`${i + 1}. ${name}`, file ? `   Its log: ${file}` : url && `   ${url}`].filter(Boolean).join("\n"));
  const read = logs.find(({ end }) => end);
  return {
    text: `${says} on GitHub for what was pushed from here (branch ${branch}, commit ${sha.slice(0, 7)}). Please find out why, and fix it.`,
    attachment: logs.length ? { label: "What failed", text: [list.join("\n"), read && `The end of the log of ${read.name}:\n\n${read.end}`].filter(Boolean).join("\n\n") } : null,
    images: [],
  };
}

const toast = (message: string) => window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message } }));

/** Hands what has failed on, with the logs: to the agent in that session, to one beside it in the same project, or to Tron's own. */
export function useFixChecks(source: string) {
  const { revealSession, openSettingsTab } = useLayout();
  const to = useHearers(source).find(({ isFar }) => !isFar);
  const [isReading, setReading] = useState(false);
  const fix = useHandler(async (pushed: Pushed, done?: () => void) => {
    if (isReading) return;
    if (!to) return openSettingsTab("models");
    if (to.needsYou) return revealSession(to.sessionId);
    setReading(true);
    const logs = await logsOf(source, pushed.sha).catch(() => []);
    const isThere = await tellSession(to.sessionId, composeFix(pushed, logs));
    setReading(false);
    // Otherwise it lies in the box there.
    if (!isThere) return revealSession(to.sessionId);
    done?.();
    if (to.sessionId !== source) toast(`${to.name} has it.`);
  });
  return { fixer: to?.name, isReading, fix, fixFollowed: (followed: Followed) => fix(followed, () => putAway(followed)) };
}
