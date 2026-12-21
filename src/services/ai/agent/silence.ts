import { spoken, type ProviderFailure } from "./transport";

/**
 * Tells once the model has sent nothing for `after` ms, with since when and whether its answer had begun,
 * and again when it speaks or the request is over.
 */
export function watchSilence(quiet: (since: number, answering: boolean) => void, over: () => void, after = 15_000) {
  let last = Date.now();
  let answering = false;
  let told = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = () => {
    const left = last + after - Date.now();
    if (left > 0) {
      timer = setTimeout(check, left);
      return;
    }
    told = true;
    quiet(last, answering);
  };
  timer = setTimeout(check, after);
  return {
    get answering() {
      return answering;
    },
    heard() {
      last = Date.now();
      answering = true;
      if (!told) return;
      told = false;
      over();
      timer = setTimeout(check, after);
    },
    stop() {
      clearTimeout(timer);
      if (told) over();
      told = false;
    },
  };
}

/** What the conversation says while a model is quiet. */
export function waitingFor(model: string, answering: boolean, loads: boolean) {
  if (answering) return `Waiting for ${model} to go on`;
  return loads ? `Waiting for ${model}, which may be loading` : `Waiting for ${model}`;
}

/**
 * What happened, for a request that ended in silence or in a broken connection: short enough for a row
 * on a phone while it is asked again, with the model's name when it is the last word.
 */
export function silenceWords(model: string, failure: ProviderFailure, answering: boolean, loads: boolean) {
  if (failure.silence === "broken") return { now: "The connection broke", end: `The connection to ${model} broke.` };
  if (answering) return { now: "The answer broke off", end: `${model} stopped in the middle of its answer.` };
  const late = `${model} did not answer in ${spoken(failure.waitedMs)}.`;
  return { now: `No answer in ${spoken(failure.waitedMs)}`, end: loads ? `${late} If it is still loading, try again when it is ready.` : late };
}
