/**
 * What a shell prints, on its way to the screens. server/handlers/sessionOutput.ts is a byte-identical copy.
 *
 * Shells hand their output over 1 KB at a time. The pieces of one screen update follow each other within a
 * millisecond, so they are sent together: the page draws one message much faster than thirty, and never half an update.
 */
import { endsInsideSentinel, stripSentinels } from "./execOutput.js";
import { OutputBrake, type Pausable } from "./outputBrake.js";

/** How long to wait for the next piece, and how long a piece waits at most. */
const UPDATE = { quiet: 2, latest: 8 };
/** The marker behind an agent's command has to be complete before it can be taken out. */
const MARKER = { quiet: 8, latest: 50 };
const UNFINISHED_MARKER_MS = 25;
const MOST_TRIES = 3;
const LARGE = 32_768;
/** The answer to a key press. It goes out at once. */
// eslint-disable-next-line no-control-regex
const ECHO = /^[^\x1b]{1,16}$/;

export class SessionOutput {
  readonly brake: OutputBrake;
  private readonly send: (data: string, at: number) => void;
  private held = "";
  private heldSince = 0;
  private sentAt = 0;
  private total = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private hidesMarkers = false;
  private tries = 0;

  /** `at` counts everything the shell has printed up to the end of `data`. Screens confirm with it what they have drawn. */
  constructor(shell: Pausable, send: (data: string, at: number) => void, onGone?: (screen: string) => void) {
    this.brake = new OutputBrake(shell, onGone);
    this.send = send;
  }

  push(data: string) {
    const now = Date.now();
    if (!this.held) this.heldSince = now;
    this.held += data;
    this.total = this.brake.add(data.length);

    if (this.held.length >= LARGE || this.brake.waiting) return this.flush();
    if (!this.hidesMarkers && now - this.sentAt > UPDATE.latest && ECHO.test(this.held)) return this.flush();
    const { quiet, latest } = this.hidesMarkers ? MARKER : UPDATE;
    this.flushIn(Math.max(0, Math.min(quiet, this.heldSince + latest - now)));
  }

  /** Sends what is held, unless it stops inside a marker. */
  flush() {
    if (this.hidesMarkers && this.tries < MOST_TRIES && endsInsideSentinel(this.held)) {
      this.tries++;
      return this.flushIn(UNFINISHED_MARKER_MS);
    }
    this.flushAll();
  }

  /** While an agent's command runs, the marker that Tron adds to it is taken out. */
  hideMarkers(on: boolean) {
    this.flushAll();
    this.hidesMarkers = on;
  }

  /** The shell has ended or is about to: nothing waits any more, and nothing is left behind. */
  end() {
    this.brake.release();
    this.flushAll();
  }

  private flushIn(ms: number) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), ms);
  }

  private flushAll() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.tries = 0;
    if (!this.held) return;
    const data = this.hidesMarkers ? stripSentinels(this.held) : this.held;
    this.held = "";
    this.sentAt = Date.now();
    if (data) this.send(data, this.total);
  }
}
