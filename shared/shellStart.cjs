/** Nobody waits longer than this for a shell that reads its startup files. */
const LONGEST_MS = 20_000;
/** One that has printed something and falls silent waits for somebody. Where Tron's mark is still to come it may only be slow. */
const SILENT_MS = 800;
const SILENT_WITHOUT_MARK_MS = 5000;
const LOOK_MS = 30;

function isStarting({ openedAt, printedAt }, prompt) {
  const now = Date.now();
  if (prompt?.speaks || now - openedAt > LONGEST_MS) return false;
  return !printedAt || now - printedAt < (prompt?.tells ? SILENT_WITHOUT_MARK_MS : SILENT_MS);
}

/**
 * Settles when a shell has read its startup files and waits at its first prompt. To an agent they would look like a
 * program that runs, and its Ctrl+C would break them off.
 */
async function whenStarted(output, prompt) {
  while (output && isStarting(output, prompt)) await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
}

/** Whether the shell waits at its prompt, once it has started. Null for one that does not say. */
async function atPrompt(output, prompt) {
  await whenStarted(output, prompt);
  return prompt?.speaks ? prompt.atPrompt : null;
}

/** PowerShell draws its prompt before it reads, and loses the Return of what comes in between. */
const CALM_MS = 150;
const NOT_CALM_MS = 3_000;
const calm = (shell) =>
  new Promise((resolve) => {
    let quiet;
    const done = () => {
      listener.dispose();
      clearTimeout(quiet);
      clearTimeout(longest);
      resolve();
    };
    const again = () => {
      clearTimeout(quiet);
      quiet = setTimeout(done, CALM_MS);
    };
    const listener = shell.onData(again);
    const longest = setTimeout(done, NOT_CALM_MS);
    again();
  });

/** Until it takes pastes, a shell still draws its prompt. Not every one says so. */
const DRAWS_MS = 500;

/** Settles once a shell reads what is typed at its first prompt. */
async function whenReady({ shell, output, prompt }) {
  await whenStarted(output, prompt);
  if (prompt?.powershell) await calm(shell);
  else for (const until = Date.now() + DRAWS_MS; !prompt?.takesPastes && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
}

/** Types a command into a new shell. Answers false when that has something else to do. */
async function typeAtPrompt(session, command) {
  await whenReady(session);
  const { prompt, type } = session;
  if (prompt?.speaks && !prompt.atPrompt) return false;
  const text = command.replace(/[\r\n]+$/, "");
  type(`${text.includes("\n") ? `\x1b[200~${text.replaceAll("\x1b", "").replace(/\r?\n/g, "\r")}\x1b[201~` : text}\r`);
  return true;
}

module.exports = { whenStarted, whenReady, typeAtPrompt, atPrompt, calm };
