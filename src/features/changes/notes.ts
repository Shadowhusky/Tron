import { readAgentTitle, readScreenBuffer } from "../../services/terminalBuffer";
import { detectAgentBrand } from "../../utils/externalAgentStatus";
import { sendAsPaste } from "../../utils/pasteToTerminal";
import { useCurrentModel } from "../box/ModelMenu";
import { composeRequest, labelOf } from "./rows";
import { addNote, giveBackNotes, hideChanges, mark, takeNotes, useChanges } from "./sheet";

const NAMES = { claude: "Claude Code", codex: "Codex" } as const;

/** Claude Code or Codex, when one of them runs in the terminal of the session now. */
export function agentInTerminal(sessionId: string): string | null {
  if (!readAgentTitle(sessionId)) return null;
  const brand = detectAgentBrand(readScreenBuffer(sessionId, 60) ?? "");
  return brand === "claude" || brand === "codex" ? NAMES[brand] : null;
}

const sayComments = (n: number) => (n === 1 ? "1 comment" : `${n} comments`);

/** What the box needs for comments: the lines they are about, and the ones that wait to be sent. */
export function useNotes(sessionId: string) {
  const { mark: marked, notes } = useChanges(sessionId);
  const { models, label } = useCurrentModel(sessionId);
  const to = notes.length ? agentInTerminal(sessionId) : null;
  const target = to ?? (models.length ? label : null);
  return {
    marked: marked && labelOf(marked.path, marked.lines),
    waiting: notes.length,
    /** The agent in the terminal they go to, instead of the model. */
    to,
    hint: marked ? "What should change here?" : notes.length ? `Send ${sayComments(notes.length)}${target ? ` to ${target}` : ""}` : null,
    unmark: () => mark(sessionId, null),
    add: (text: string) => addNote(sessionId, text),
    /** Everything in one request, with what was typed. Tron's agent gets it through `ask`, which says whether it took it. */
    send: async (typed: string, ask: (prompt: string) => Promise<boolean>, empty: () => void) => {
      const taken = takeNotes(sessionId);
      const prompt = composeRequest(taken, typed);
      if (agentInTerminal(sessionId)) {
        sendAsPaste(sessionId, prompt);
        empty();
        return hideChanges(sessionId);
      }
      hideChanges(sessionId, true);
      if (!(await ask(prompt))) giveBackNotes(sessionId, taken);
    },
  };
}
