import type { AgentStep } from "../types";

const REMOVE_ON_STOP = [
  "streaming_thinking",
  "streaming_response",
  "thinking",
  "thought",
];

/**
 * The agent thread after a manual Stop: in the CURRENT run (after the last
 * separator) transient thinking goes away and running steps become "stopped";
 * a "Stopped" marker always ends the turn, even when all thinking was removed. Earlier turns
 * are never touched.
 */
export function threadAfterStop(thread: AgentStep[]): AgentStep[] {
  let from = 0;
  for (let i = thread.length - 1; i >= 0; i--) {
    if (thread[i].step === "separator") {
      from = i + 1;
      break;
    }
  }
  const current = thread.slice(from);
  const cleaned = current
    .filter((s) => !REMOVE_ON_STOP.includes(s.step))
    .map((s) =>
      s.step === "executing" || s.step === "streaming"
        ? { ...s, step: "stopped" }
        : s,
    );
  return [
    ...thread.slice(0, from),
    ...cleaned,
    ...(cleaned.at(-1)?.step === "stopped"
      ? []
      : [{ step: "stopped", output: "Stopped" }]),
  ];
}
