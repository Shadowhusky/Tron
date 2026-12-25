import type { Pausable } from "../../shared/outputBrake.cjs";
import type { Ended } from "../../shared/programSays.cjs";
import type { HistoryStore } from "../../shared/sessionHistory.cjs";
import { drawingOf, historyToDraw, missedSince, SessionOutput, type Resizable, type Size } from "../../shared/sessionOutput.cjs";

type Shell = Pausable & Resizable & { onData(listener: (data: string) => void): unknown };

/** Everything a shell prints is kept for later and sent to the screens, which say what they have drawn. */
export class Outputs {
  private outputs = new Map<string, SessionOutput>();
  private histories: HistoryStore;
  private printed: (sessionId: string, text: string, isNews: boolean) => void;
  private ended: (sessionId: string, command: Ended) => void;

  /**
   * `printed` gets what is complete of the output, see `SessionHistory.add`, and whether the shell or a program has said
   * something with it, and `ended` every long command that is over.
   */
  constructor(histories: HistoryStore, printed: (sessionId: string, text: string, isNews: boolean) => void = () => {}, ended: (sessionId: string, command: Ended) => void = () => {}) {
    this.histories = histories;
    this.printed = printed;
    this.ended = ended;
  }

  /** Goes on below what the session showed before. `windows` is the build of the console that this shell runs in. */
  open(sessionId: string, shell: Shell, send: (data: string, at: number, size: Size) => void, windows?: number): SessionOutput {
    const left = this.outputs.get(sessionId)?.left() ?? this.histories.saved(sessionId);
    this.close(sessionId);
    const output = new SessionOutput(shell, send, { left, windows });
    this.outputs.set(sessionId, output);
    this.histories.keepPicture(sessionId, () => output.left());
    shell.onData((data) => {
      if (this.outputs.get(sessionId) !== output) return;
      const complete = this.histories.add(sessionId, data);
      const isNews = output.says.hear(complete);
      this.printed(sessionId, complete, isNews);
      const ended = isNews && output.says.takeEnded();
      if (ended) this.ended(sessionId, ended);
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

  draw(sessionId: string, above?: number) {
    return drawingOf(this.outputs.get(sessionId), this.histories, sessionId, above);
  }

  /** The session has another past: a saved one that somebody opened. */
  startOver(sessionId: string, left: string) {
    this.outputs.get(sessionId)?.startOver(left, this.histories.text(sessionId));
    this.histories.replace(sessionId, left);
  }

  /** Its rows are gone, but the line that is being typed. */
  clear(sessionId: string) {
    this.outputs.get(sessionId)?.picture.clear();
    this.histories.replace(sessionId, "");
  }

  resize(sessionId: string, cols: number, rows: number) {
    this.outputs.get(sessionId)?.resize(cols, rows);
  }

  close(sessionId: string) {
    const output = this.outputs.get(sessionId);
    output?.end();
    output?.picture.dispose();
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
