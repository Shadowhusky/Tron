/**
 * Makes a shell wait when it prints faster than the screens showing it can draw.
 * No imports, so tests and the server can use it too: server/handlers/outputBrake.ts is a byte-identical copy.
 */

/** Characters a screen may be behind before the shell waits, and how close it gets before the shell goes on. */
export const FAR_BEHIND = 100_000;
export const CAUGHT_UP = 5_000;
/** A screen that says nothing for this long while the shell waits gets another round: a stuck page slows a shell, it never stops it. */
export const SILENT_MS = 3_000;
/** After this many silent rounds in a row nobody is there any more. */
export const ROUNDS = 3;
const LOOK_MS = 50;

export interface Pausable {
  pid: number;
  pause(): void;
  resume(): void;
}

interface Screen {
  drawn: number;
  heard: number;
  silent: number;
}

/** A process that ended while it was paused still has output waiting, and node-pty drops it after 200 ms. */
function hasEnded(pid: number): boolean {
  if (pid <= 0) return false; // SSH sessions have no process here and end only after their last output.
  try {
    process.kill(pid, 0);
    return false;
  } catch (e) {
    return (e as { code?: string }).code === "ESRCH";
  }
}

export class OutputBrake {
  private readonly shell: Pausable;
  private readonly onGone?: (screen: string) => void;
  private readonly screens = new Map<string, Screen>();
  private sent = 0;
  private released = false;
  private looking: ReturnType<typeof setInterval> | null = null;

  /** With `onGone` a screen that stays silent is given up. It is on the caller to cut its connection. */
  constructor(shell: Pausable, onGone?: (screen: string) => void) {
    this.shell = shell;
    this.onGone = onGone;
  }

  get waiting(): boolean {
    return this.looking !== null;
  }

  /** Counts output on its way to the screens and returns how much that makes in total. */
  add(length: number): number {
    this.sent += length;
    this.decide();
    return this.sent;
  }

  /** A screen has drawn everything up to `total`. Nobody waits for a screen that never says so, like an older Tron. */
  confirm(screen: string, total: number) {
    if (!Number.isFinite(total)) return;
    const drawn = Math.min(this.sent, Math.max(total, this.screens.get(screen)?.drawn ?? 0));
    this.screens.set(screen, { drawn, heard: Date.now(), silent: 0 });
    this.decide();
  }

  /** The page was loaded again or closed, or its connection is gone. */
  forget(screen: string) {
    if (this.screens.delete(screen)) this.decide();
  }

  /** The shell ends: whatever it still has to say comes out now. */
  release() {
    this.released = true;
    this.goOn();
  }

  private decide() {
    let behind = 0;
    for (const { drawn } of this.screens.values()) behind = Math.max(behind, this.sent - drawn);
    if (behind > FAR_BEHIND) this.stop();
    else if (behind < CAUGHT_UP) this.goOn();
  }

  private stop() {
    if (this.looking || this.released) return;
    this.shell.pause();
    const since = Date.now();
    this.looking = setInterval(() => this.look(since), LOOK_MS);
  }

  private goOn() {
    if (!this.looking) return;
    clearInterval(this.looking);
    this.looking = null;
    this.shell.resume();
  }

  private look(since: number) {
    if (hasEnded(this.shell.pid)) return this.release();
    const now = Date.now();
    for (const [name, screen] of this.screens) {
      if (this.sent - screen.drawn < CAUGHT_UP || now - Math.max(screen.heard, since) < SILENT_MS) continue;
      screen.drawn = this.sent;
      if (!this.onGone || ++screen.silent < ROUNDS) continue;
      this.screens.delete(name);
      this.onGone(name);
    }
    this.decide();
  }
}
