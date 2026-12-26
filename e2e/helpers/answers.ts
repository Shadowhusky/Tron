import type { ElectronApplication } from "@playwright/test";

/**
 * Stands before one part of the app: it fails, or it never answers, until it `works` again. With `only`, just for calls
 * about these, e.g. `{ reconnectId: id }`.
 */
export const answers = (app: ElectronApplication, channel: string, how: "fail" | "never come" | "work", only: Record<string, unknown> = {}) =>
  app.evaluate(({ ipcMain }, { channel, how, only }) => {
    type Handler = (event: unknown, about?: Record<string, unknown>, ...more: unknown[]) => unknown;
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers;
    const real = ((globalThis as unknown as { real?: Record<string, Handler> }).real ??= {});
    real[channel] ??= handlers.get(channel)!;
    handlers.set(channel, (event, about, ...more) => {
      if (how === "work" || Object.entries(only).some(([name, value]) => about?.[name] !== value)) return real[channel](event, about, ...more);
      if (how === "fail") throw new Error("EIO: the disk did not answer");
      return new Promise(() => {});
    });
  }, { channel, how, only });
