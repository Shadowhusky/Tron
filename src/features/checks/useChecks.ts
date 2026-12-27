import { useEffect, useReducer, useState } from "react";
import type changes from "../../../shared/changes.cjs";
import type { Failure, Followed, State } from "../../../shared/checks.cjs";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { isBoxAway } from "../../hooks/useBoxPlace";
import { useHandler } from "../../hooks/useHandler";
import { isAtPrompt, subscribeBlocks } from "../../services/blocks";
import { failureOf, isFree, putAway, repeatChecks, useFollowed } from "../../services/checks";
import { typeLine } from "../../services/keys";
import { installedAgents, PROGRAMS, type Agent } from "../../services/pastConversations";
import { tellSession, type Told } from "../../services/tellSession";
import { useSummary } from "../changes/look";
import { isHere } from "../../utils/machines";
import { isWindowsPath } from "../../utils/platform";
import { shellText } from "../../utils/shellPaths";
import { useHearers, type Hearer } from "../pages/useHearers";

/** Only pushes from this computer are followed, and another one can have a folder with the same path. */
export const pushedFrom = (followed: Followed[], summary: changes.Summary | null | undefined, session: Parameters<typeof isHere>[0]) =>
  isHere(session) ? followed.find(({ top, branch }) => top === summary?.top && branch === summary.branch) : undefined;

/** What was pushed last from the branch that this session is on. */
export function useChecksHere(sessionId: string): Followed | undefined {
  const { sessions } = useLayout();
  return pushedFrom(useFollowed(), useSummary(sessionId), sessions.get(sessionId));
}

export const stateOf = ({ failed, asks, cancelled, isOver, runs }: Followed): State =>
  failed.length ? "failed" : !isOver ? (runs ? "runs" : "waits") : asks ? "asks" : cancelled ? "cancelled" : "passed";

/** The same when something has failed, for the session that has pushed it, or for all of them once that is closed. */
export function useFailedHere(sessionId: string): Followed | undefined {
  const { sessions } = useLayout();
  const here = useChecksHere(sessionId);
  return here?.failed.length && (here.sessionId === sessionId || !sessions.has(here.sessionId)) ? here : undefined;
}

/** What has failed where no box in sight says so. */
export function useUnseenFailures(onScreen: Set<string>): Followed[] {
  const { config } = useConfig();
  const failed = useFollowed().filter((one) => one.failed.length > 0 && one.isNews);
  // The box steps aside when a program begins.
  const [, again] = useReducer((times: number) => times + 1, 0);
  const some = failed.length > 0;
  useEffect(() => (some ? subscribeBlocks(again) : undefined), [some]);
  return failed.filter(({ sessionId }) => !onScreen.has(sessionId) || isBoxAway(sessionId, config));
}

type Pushed = Pick<Followed, "says" | "sha" | "keeps">;

const wishOf = ({ keeps }: Pushed) => (keeps ? "Please find out why, fix it, and push the repair." : "Please find out why, and fix it.");
const sayFailure = ({ says, sha }: Pushed) => `${says} on GitHub for what was pushed from here (commit ${sha.slice(0, 7)}).`;
/** For an agent that is there. */
export const composeFix = (pushed: Pushed, failure: Failure | null): Told => ({
  text: `${sayFailure(pushed)} ${wishOf(pushed)}`,
  attachment: failure && { label: "What failed", text: failure.about },
  images: [],
});
/** For one that begins with it. */
export const fixLine = (agent: Agent, pushed: Pushed, { file }: Failure, onWindows: boolean) =>
  `${PROGRAMS[agent]} ${shellText(`${sayFailure(pushed)} What failed, and where the logs are, stands in ${file}. ${wishOf(pushed)}`, onWindows)}`;

const toast = (message: string) => window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message } }));
export const startAgain = (sessionId: string, sha: string) =>
  void repeatChecks(sessionId, sha).then((against) => against && toast(against), () => toast("That did not work. Try again."));
const PROMPT_MS = 15_000;
async function reachesPrompt(sessionId: string) {
  for (const until = Date.now() + PROMPT_MS; !isAtPrompt(sessionId) && Date.now() < until; ) await new Promise((done) => setTimeout(done, 100));
}

/**
 * Hands what has failed on, with the logs: to the agent in that session, to one beside it in the same project, or to Tron's
 * own. Where there is none, the one that somebody used last in the project starts with it.
 */
export function useFixChecks(source: string) {
  const { sessions, revealSession, openSettingsTab, openFolder } = useLayout();
  const to = useHearers(source).find(({ isFar }) => !isFar);
  const [isReading, setReading] = useState(false);

  /** Returns true once somebody has it. */
  const start = async (pushed: Pushed) => {
    const { cwd, inApp } = sessions.get(source) ?? {};
    const [failure, [agent]] = await Promise.all([failureOf(source, pushed.sha), installedAgents(cwd)]);
    if (!agent) return void openSettingsTab("models");
    if (!failure) return void toast("GitHub does not answer.");
    const isIdle = isAtPrompt(source);
    if (!isIdle && inApp) return void toast("Something still runs in this session.");
    const id = isIdle ? source : await openFolder(source, cwd, undefined, "below");
    await reachesPrompt(id);
    typeLine(id, fixLine(agent, pushed, failure, isWindowsPath(cwd ?? "")));
    if (id !== source) toast(`${agent} works on it.`);
    return true;
  };
  const tell = async (pushed: Pushed, { sessionId, name }: Hearer) => {
    const isThere = await tellSession(sessionId, composeFix(pushed, await failureOf(source, pushed.sha).catch(() => null)));
    // Otherwise it lies in the box there.
    if (!isThere) return void revealSession(sessionId);
    if (sessionId !== source) toast(`${name} has it.`);
    return true;
  };
  const fix = useHandler(async (pushed: Pushed, done?: () => void) => {
    if (isReading) return;
    if (to?.needsYou) return revealSession(to.sessionId);
    setReading(true);
    const isGiven = await (to ? tell(pushed, to) : start(pushed)).catch(() => void toast("That did not work. Try again."));
    setReading(false);
    if (isGiven) done?.();
  });
  /** Nobody has pressed anything: it waits until the agent or the prompt is free, and leaves every screen as it is. False when it was not. */
  const fixByItself = useHandler(async (followed: Followed) => {
    const { cwd } = sessions.get(source) ?? {};
    if (isReading || to?.needsYou || !(to || isAtPrompt(source)) || !(await isFree(to?.sessionId ?? source))) return false;
    const [failure, [agent]] = await Promise.all([failureOf(source, followed.sha), to ? [] : installedAgents(cwd)]);
    if (!failure || !(to || (agent && isAtPrompt(source)))) return false;
    // When a question has just come there, it lies in the box, below that question.
    if (to) await tellSession(to.sessionId, composeFix(followed, failure));
    else await typeLine(source, fixLine(agent, followed, failure, isWindowsPath(cwd ?? "")));
    putAway(followed, true);
    toast(`${followed.says}. ${to?.name ?? agent} works on it.`);
    return true;
  });
  return { fixer: to?.name ?? "an agent", isReading, fix, fixFollowed: (followed: Followed) => fix(followed, () => putAway(followed, true)), fixByItself };
}
