import type { AgentStep } from "../../types";

/** Notes when each step began and ended. Steps that did not change stay the same object. */
export function stampTimes(before: AgentStep[], after: AgentStep[], now = Date.now()): AgentStep[] {
  return after.map((step, i) => {
    const { payload } = step;
    if (!payload || step === before[i]) return step;
    if (step.step === "executing" && !payload.startedAt) return { ...step, payload: { ...payload, startedAt: now } };
    if ((step.step !== "executed" && step.step !== "failed") || payload.finishedAt) return step;
    const startedAt = before[i]?.step === "executing" ? before[i].payload?.startedAt : undefined;
    return { ...step, payload: { ...payload, startedAt, finishedAt: now } };
  });
}

/** The time spent waiting for a yes is not time spent running. */
export function restartClock(steps: AgentStep[], now = Date.now()): AgentStep[] {
  const at = steps.map((s) => s.step).lastIndexOf("executing");
  return steps.map((s, i) => (i === at && s.payload ? { ...s, payload: { ...s.payload, startedAt: now } } : s));
}
