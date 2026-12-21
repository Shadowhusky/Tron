/** What the run did before its answer, as far as these rules care. */
export interface BeforeAnswer {
  /** A command ran, a file was written or a page was read. */
  worked: boolean;
  /** A program the run started is still going. */
  running: boolean;
  /** Loops were broken up, so the answer may name what is left. */
  stuck: boolean;
  /** The request or the last result already spoke of an error. */
  troubled: boolean;
}

/** An answer that tells nothing, such as "Done." */
export const saysNothing = (answer: string) =>
  /^(task completed|done|finished|completed|all done|it'?s done|that'?s it|everything is (set up|done|ready)|ok|okay)\s*[.!]?\s*$/i.test(answer.trim());

export const namesTrouble = (text: string) => /\b(error|issue|problem|bug|fail|broken)\b/i.test(text);

export const endsAsQuestion = (request: string) => /[?？؟\u037e]\s*$/.test(request);

/**
 * Why an answer reads like unfinished work, or null. This goes by English
 * words, so it is a suspicion and no verdict: a request that only wanted to
 * know something may well be answered with "run `npm start`" or "it throws an error".
 */
export function suspicious(answer: string, before: BeforeAnswer): string | null {
  const text = answer.toLowerCase();

  const asksLeave =
    /\b(would you like|shall i|do you want me to|want me to|should i)\b.+\b(continue|proceed|go ahead|fix|create|implement|install|build)\b/.test(text);
  const plans =
    /\b(i'll|i will|let me(?! know)|i'm going to|i need to)\b.+\b(create|build|implement|check|modify|fix|write|set up|configure|update|install|make|add|start|search|fetch|look|find|perform|do|run|try)\b/.test(text);
  const leavesSteps =
    /\b(i('ll| will) need to|next steps?|to proceed|remaining|still need)\b/.test(text) &&
    !before.stuck &&
    !/\b(is|are|shows? it's|was)\b\s+(set up)\b/.test(text);
  if (asksLeave || plans || leavesSteps)
    return `REJECTED: Your final_answer describes unfinished work. You are an ACTION agent — do NOT ask permission to continue. Just DO the remaining steps yourself (fix errors, install dependencies, write code, etc.) and THEN give final_answer when everything is actually done and working.`;

  const namesOpenError =
    /\b(error|issue|problem|bug|fail|broken|cannot read|undefined)\b/.test(text) &&
    !/\b(fixed|resolved|solved|because|caused by|due to|requires?|you need|configured|working|running|active|set up|ready)\b/.test(text);
  if (namesOpenError && !before.stuck && !before.troubled)
    return `REJECTED: Your final_answer mentions errors that are not fixed. Do NOT report errors as done. Fix them first (read the error, identify root cause, apply fix), then give final_answer when working.`;

  const tellsToRun = /\b(run|execute|use the command|to (start|run|launch|install|configure))\b.*[`"']/.test(text);
  const quoted = tellsToRun && !before.running && answer.match(/[`"']([^`"']{5,})[`"']/);
  if (quoted)
    return `REJECTED: Do NOT tell the user to run commands. You are an ACTION agent — execute "${quoted[1]}" yourself using run_in_terminal or execute_command. Then give final_answer when done.`;

  const isBareCommand =
    answer.length > 0 &&
    answer.length < 60 &&
    !/[.,!]/.test(answer) &&
    !/^(I |The |It |Yes|No |Done|Here|Sure|OK|Thank|Note)/i.test(answer) &&
    /^[a-z][\w/-]*(\s+\S+)*$/i.test(answer);
  if (isBareCommand && !before.worked && !before.running && !before.stuck)
    return `REJECTED: Your final_answer "${answer}" looks like a shell command you should EXECUTE, not report. Use execute_command to run it and show the user the RESULT, not the command itself.`;

  return null;
}
