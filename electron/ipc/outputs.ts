import type { Pausable } from "../../shared/outputBrake.cjs";
import type { HistoryStore } from "../../shared/sessionHistory.cjs";
import { historyToDraw, missedSince, SessionOutput } from "../../shared/sessionOutput.cjs";

type Shell = Pausable & { onData(listener: (data: string) => void): unknown };

/** Everything a shell prints is kept for later and sent to the screens, which say what they have drawn. */
export class Outputs {
  private outputs = new Map<string, SessionOutput>();
  private histories: HistoryStore;
  private printed: (sessionId: string, text: string) => void;

  /** `printed` gets what is complete of the output, see `SessionHistory.add`. */
  constructor(histories: HistoryStore, printed: (sessionId: string, text: string) => void = () => {}) {
    this.histories = histories;
    this.printed = printed;
  }

  open(sessionId: string, shell: Shell, send: (data: string, at: number) => void): SessionOutput {
    this.close(sessionId);
    const output = new SessionOutput(shell, send);
    this.outputs.set(sessionId, output);
    shell.onData((data) => {
      if (this.outputs.get(sessionId) !== output) return;
      const complete = this.histories.add(sessionId, data);
      this.printed(sessionId, complete);
      output.says.hear(complete);
      output.push(data);
    });
    return output;
  }

  get(sessionId: string) {
    return this.outputs.get(sessionId);
  }

  history(sessionId: string) {
    return historyToDraw(this.outputs.get(sessionId), this.histories.text(sessionId));
  }

  missed(sessionId: string, at: number | null) {
    return missedSince(this.outputs.get(sessionId), this.histories, sessionId, at);
  }

  close(sessionId: string) {
    this.outputs.get(sessionId)?.end();
    this.outputs.delete(sessionId);
  }

  /** A screen has drawn the output of a session up to `at`, or with `null` does not show it any more. */
  confirm(screen: string, sessionId: string, at: number | null) {
    const brake = this.outputs.get(sessionId)?.brake;
    if (at === null) brake?.forget(screen);
    else brake?.confirm(screen, at);
  }

  /** No shell waits for this screen any more. */
  forget(screen: string) {
    for (const { brake } of this.outputs.values()) brake.forget(screen);
  }
}
