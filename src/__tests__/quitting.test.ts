import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";

class App extends EventEmitter {
  ended = false;
  quit() {
    let held = false;
    this.emit("will-quit", { preventDefault: () => (held = true) });
    this.ended ||= !held;
  }
}
const electron = vi.hoisted(() => ({ app: null as unknown }));
vi.mock("electron", () => electron);

/** Something to finish, and the way to finish it. */
function job() {
  let done = () => {};
  const finish = vi.fn(() => new Promise<void>((resolve) => (done = resolve)));
  return { finish, end: () => done() };
}
const settled = () => new Promise((resolve) => setTimeout(resolve));

describe("quitting", () => {
  let app: App;
  let finishBeforeQuit: typeof import("../../electron/quitting").finishBeforeQuit;
  beforeEach(async () => {
    electron.app = app = new App();
    vi.resetModules();
    ({ finishBeforeQuit } = await import("../../electron/quitting"));
  });

  it("waits for everything, also when it is told to quit again", async () => {
    const [output, record] = [job(), job()];
    finishBeforeQuit(() => true, output.finish);
    finishBeforeQuit(() => true, record.finish);
    app.quit();
    app.quit();
    record.end();
    await settled();
    app.quit();
    expect(app.ended).toBe(false);
    output.end();
    await settled();
    expect(app.ended).toBe(true);
    expect(output.finish).toHaveBeenCalledTimes(1);
  });

  it("ends at once when nothing is left to do, and also when something fails", async () => {
    const needed = vi.fn(() => false);
    finishBeforeQuit(needed, () => Promise.reject(new Error("no disk")));
    app.quit();
    expect(app.ended).toBe(true);

    app.ended = false;
    needed.mockReturnValue(true);
    app.quit();
    expect(app.ended).toBe(false);
    await settled();
    expect(app.ended).toBe(true);
  });
});
