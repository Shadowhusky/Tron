/** Screens of devices elsewhere are named so. Every other screen is the app's. */
export const ELSEWHERE = "elsewhere:";

const roleOf = (screen: string) => (screen.startsWith(ELSEWHERE) ? screen : "app");

/**
 * The size of a shell follows the screen that typed in it last. The app leads until a device types, and again once
 * it types itself or the device lets go.
 */
export class Sizes {
  private wanted = new Map<string, Map<string, [cols: number, rows: number]>>();
  private typer = new Map<string, string>();
  private resize: (id: string, cols: number, rows: number) => void;

  constructor(resize: (id: string, cols: number, rows: number) => void) {
    this.resize = resize;
  }

  /** A new shell, at the size the app made it. */
  started(id: string, cols: number, rows: number) {
    this.ended(id);
    this.wanted.set(id, new Map([["app", [cols, rows]]]));
  }

  /** A screen shows the session at this size. */
  sized(id: string, screen: string, cols: number, rows: number) {
    const role = roleOf(screen);
    const wanted = this.wanted.get(id) ?? new Map();
    this.wanted.set(id, wanted.set(role, [cols, rows]));
    if (this.lead(id) === role) this.resize(id, cols, rows);
  }

  typed(id: string, screen: string) {
    const role = roleOf(screen);
    if (this.lead(id) === role) return;
    this.follow(id, role);
  }

  /** A device shows the session no more, or with no `id` none of them. */
  left(screen: string, id?: string) {
    for (const session of id ? [id] : [...this.wanted.keys()]) {
      this.wanted.get(session)?.delete(screen);
      if (this.lead(session) === screen) this.follow(session, "app");
    }
  }

  ended(id: string) {
    this.wanted.delete(id);
    this.typer.delete(id);
  }

  private lead(id: string) {
    return this.typer.get(id) ?? "app";
  }

  private follow(id: string, role: string) {
    if (role === "app") this.typer.delete(id);
    else this.typer.set(id, role);
    const size = this.wanted.get(id)?.get(role);
    if (size) this.resize(id, ...size);
  }
}
