import { useSyncExternalStore } from "react";
import { getRecentCompletedBlocks, subscribeBlocks } from "../../../services/blocks";
import { getTerminalSelection, readViewportText } from "../../../services/terminalBuffer";
import { commandSnapshot, snapshot, starterPrompts, type Starter } from "../assistant";
import { useThread } from "../threadContext";

const MAX_COMMAND = 40;

function onScreen(sessionId: string) {
  const block = getRecentCompletedBlocks(sessionId, 1)[0];
  return (
    snapshot("Selection", getTerminalSelection(sessionId)) ||
    snapshot("Screen", readViewportText(sessionId)) ||
    (block ? commandSnapshot(block) : null)
  );
}

/** What to start with. Nothing is sent that the person has not seen in the box first, except the review. */
export function ThreadEmpty() {
  const { sessionId, agent, put, ask } = useThread();
  const block = useSyncExternalStore(
    (changed) => subscribeBlocks((id) => id === sessionId && changed()),
    () => getRecentCompletedBlocks(sessionId, 1)[0],
  );
  const failed = block && block.exitCode > 0 ? block : null;
  const fill = (starter: Starter, attachment = onScreen(sessionId)) => {
    const { prompt, mode } = starterPrompts[starter];
    put(prompt, { mode, attachment });
  };
  const command = failed?.command.trim().split("\n")[0] ?? "";
  const name = command.length > MAX_COMMAND ? `${command.slice(0, MAX_COMMAND)}…` : command;

  if (agent) {
    return (
      <article className="thread-part" data-last>
        <header className="thread-head"><h3>A new conversation</h3></header>
        <div className="thread-body"><p className="thread-message">What you and {agent} say to each other can be read here.</p></div>
      </article>
    );
  }
  return (
    <article className="thread-part" data-last>
      <header className="thread-head"><h3>Ask about this terminal</h3></header>
      <div className="thread-body thread-starters">
        {failed && (
          <button type="button" onClick={() => fill("diagnose", commandSnapshot(failed))}>
            Find out why {name || "the last command"} failed
          </button>
        )}
        <button type="button" onClick={() => fill("explain")}>Explain what’s on screen</button>
        <button type="button" onClick={() => ask(starterPrompts.review.prompt)}>Review my changes</button>
        <button type="button" onClick={() => fill("generate", null)}>Write a command</button>
      </div>
    </article>
  );
}
