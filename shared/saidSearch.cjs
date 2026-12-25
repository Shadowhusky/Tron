// Looks for words in all that somebody and their agents have said on this computer. Some threads read the files of the
// agents for that. Nothing of it is kept but the places in them where somebody speaks, so that the next look is quick.
const os = require("node:os");
const path = require("node:path");
const { Worker } = require("node:worker_threads");

const THREADS = Math.max(1, Math.min(4, os.availableParallelism() >> 1));
/** So long a question waits for something new. */
const WAIT_MS = 1_000;
/** After that nobody asks any more, for a page that is gone says no goodbye. */
const FORGOTTEN_MS = 5_000;
/** The threads stay a while for whoever types on. */
const REST_MS = 20_000;

class SaidSearch {
  #threads = new Set();
  /** The number of the search that counts. Threads look at it between two pieces of a file. */
  #now = new Int32Array(new SharedArrayBuffer(4));
  #run = null;
  #timer;
  /** By file, see `lastWith`. */
  #known;

  constructor(known = new Map()) {
    this.#known = known;
  }

  /** What it looks for, until somebody has heard all of it. Whoever asks after that wants to know what is new. */
  get wanted() {
    return this.#run?.isTold ? undefined : this.#run?.wanted;
  }

  /** Begins to look for something else. The jobs, `{ words, file, agent, about }`, come in the order in which somebody wants to hear of them. */
  start(wanted, jobs, most) {
    this.stop();
    this.#run = { id: this.#now[0], wanted, jobs, most, next: 0, told: 0, results: [], found: [], isAll: !jobs.length, wake: () => {} };
    clearTimeout(this.#timer);
    while (this.#threads.size < Math.min(THREADS, jobs.length)) this.#add();
    for (const thread of this.#threads) if (!thread.isBusy) this.#give(thread);
  }

  /** What has been found beyond the first `have`, after a moment of waiting for more, and whether that was all. */
  async more(have = 0) {
    const run = this.#run;
    if (!run) return { found: [], isAll: true };
    this.#restIn(FORGOTTEN_MS);
    if (!run.isAll && run.found.length <= have) {
      let timer;
      await new Promise((wake) => {
        run.wake = wake;
        timer = setTimeout(wake, WAIT_MS);
      });
      clearTimeout(timer);
    }
    const isAll = run.isAll || run !== this.#run;
    run.isTold = isAll;
    return { found: run.found.slice(have), isAll };
  }

  stop() {
    Atomics.add(this.#now, 0, 1);
    this.#run?.wake();
    this.#run = null;
    this.#restIn(REST_MS);
  }

  #restIn(ms) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      if (this.#run) return this.stop();
      for (const thread of this.#threads) void thread.worker.terminate();
      this.#threads.clear();
    }, ms);
    this.#timer.unref?.();
  }

  #add() {
    const thread = { worker: new Worker(path.join(__dirname, "saidSearchThread.cjs"), { workerData: { now: this.#now } }), isBusy: false, at: -1 };
    thread.worker.unref();
    thread.worker.on("message", ({ run, at, file, found, known }) => {
      thread.isBusy = false;
      this.#known.set(file, known);
      if (run === this.#run?.id) this.#take(at, found);
      this.#give(thread);
    });
    thread.worker.on("error", (error) => {
      console.error("[Tron] A thread of the search has ended:", error);
      this.#threads.delete(thread);
      const run = this.#run;
      if (!run) return;
      if (thread.isBusy) this.#take(thread.at, null);
      if (this.#threads.size) return;
      run.isAll = true;
      run.wake();
    });
    this.#threads.add(thread);
  }

  #give(thread) {
    const run = this.#run;
    if (!run || run.isAll || run.next === run.jobs.length) return;
    const at = run.next++;
    const { words, file, agent } = run.jobs[at];
    Object.assign(thread, { isBusy: true, at });
    thread.worker.postMessage({ run: run.id, at, words, file, agent, known: this.#known.get(file) });
  }

  /** A result waits for those before it, or the newer ones would come in above what somebody reads already. */
  #take(at, found) {
    const run = this.#run;
    run.results[at] = found;
    const before = run.found.length;
    for (; run.told < run.jobs.length && run.results[run.told] !== undefined && run.found.length < run.most; run.told++) {
      const result = run.results[run.told];
      if (result) run.found.push({ ...run.jobs[run.told].about, ...result });
    }
    run.isAll = run.told === run.jobs.length || run.found.length === run.most;
    if (run.isAll || run.found.length > before) run.wake();
  }
}

module.exports = { SaidSearch };
