/** Which folder a shell is in. server/handlers/shellFolder.ts is a byte-identical copy. */

/** How long a shell may take to answer an Enter, and when its answer counts as complete. */
const ANSWER_MS = 500;
const QUIET_MS = 60;
const LOOK_MS = 10;

/** What it knows holds only for as long as nothing has happened in the shell that could change it. */
export class ShellFolder {
  private readonly blockEnd: string;
  private readonly lookUp: () => Promise<string | null>;
  private known: string | null = null;
  /** The shell itself said so at its prompt, see `TronBlockEnd` in shellIntegration.ts. */
  private told = false;
  private enteredAt = 0;
  private printedAt = 0;
  private looking: Promise<string | null> | null = null;

  constructor(pid: number, lookUp: () => Promise<string | null>) {
    // Text that only looks like a message of the shell does not know its process id.
    this.blockEnd = `\x1b]1337;TronBlockEnd;${pid};`;
    this.lookUp = lookUp;
  }

  /** Plain text waits for an Enter and changes nothing. */
  typed(data: string) {
    // eslint-disable-next-line no-control-regex
    if (!/[\x00-\x1f\x7f]/.test(data)) return;
    this.forget();
    if (/[\r\n]/.test(data)) this.enteredAt = Date.now();
  }

  printed(text: string) {
    this.printedAt = Date.now();
    if (text.includes(this.blockEnd)) this.hear(text);
    else if (!this.told) this.forget();
  }

  /** Right after an Enter the shell gets a moment to do what it was told. */
  async get(): Promise<string | null> {
    while (this.known === null && this.isAnswering()) await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
    if (this.known !== null) return this.known;
    const looking = (this.looking ??= this.lookUp());
    const folder = await looking;
    if (this.looking === looking) {
      this.looking = null;
      this.known = folder;
    }
    return this.known ?? folder;
  }

  private hear(text: string) {
    const [, , folder] = text.slice(text.lastIndexOf(this.blockEnd) + this.blockEnd.length).split("\x07", 1)[0].split(";");
    this.forget();
    if (!folder) return;
    try {
      this.known = decodeURIComponent(folder);
      this.told = true;
      this.enteredAt = 0;
    } catch { /* not UTF-8 */ }
  }

  private forget() {
    this.known = null;
    this.told = false;
    this.looking = null;
  }

  private isAnswering(): boolean {
    const now = Date.now();
    const answered = this.printedAt >= this.enteredAt && now - this.printedAt > QUIET_MS;
    return now - this.enteredAt < ANSWER_MS && !answered;
  }
}
