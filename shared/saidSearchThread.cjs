// One of the threads of saidSearch.cjs. It looks through one conversation after the other.
const { parentPort, workerData } = require("node:worker_threads");
const claudeSays = require("./claudeSays.cjs");
const codexSays = require("./codexSays.cjs");
const { lastWith } = require("./saidWords.cjs");

const LANGUAGES = { "Claude Code": claudeSays, Codex: codexSays };

parentPort.on("message", ({ run, at, words, file, agent, known }) => {
  let result = { found: null, known };
  try {
    result = lastWith(words, file, LANGUAGES[agent], known, () => Atomics.load(workerData.now, 0) !== run);
  } catch {
    // It has gone in the meantime. The others can still be looked through.
  }
  parentPort.postMessage({ run, at, file, ...result });
});
