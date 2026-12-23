// The shells' process, see `ShellHost`. Its main thread passes messages between the main process, the pages' ports
// and the thread that runs the shells, `ptyThread.ts`.
import path from "path";
import { Worker } from "worker_threads";
import type { MessagePortMain } from "electron";

const shells = new Worker(path.join(__dirname, "ptyThread.js"));
const screens = new Map<string, MessagePortMain>();
/** All that a page may ask of the shells. */
const FROM_PAGES = new Set(["terminal.write", "terminal.drawn", "terminal.getHistory", "terminal.getPicture"]);

shells.on("message", (message) => {
  if (message.type === "data" || message.type === "exit") for (const port of screens.values()) port.postMessage(message);
  else if (message.type === "asked") screens.get(message.screen)?.postMessage(message);
  else process.parentPort.postMessage(message);
});
shells.on("error", (error) => console.error("[Terminal] The shells' thread failed:", error));
// The main process starts the shells' process again, and says that the shells have ended.
shells.on("exit", () => process.exit(1));

function addScreen(screen: string, port: MessagePortMain) {
  screens.set(screen, port);
  port.on("message", ({ data }) => {
    if (FROM_PAGES.has(data?.type)) shells.postMessage({ ...data, screen });
  });
  port.on("close", () => forget(screen));
  port.start();
}

function forget(screen: string) {
  screens.get(screen)?.close();
  if (screens.delete(screen)) shells.postMessage({ type: "forget", screen });
}

process.parentPort.on("message", ({ data, ports }) => {
  if (data.type === "screen") addScreen(data.screen, ports[0]);
  else if (data.type === "forget") forget(data.screen);
  else shells.postMessage(data);
});

// Every shell would end with this process. Nobody may be there to hear about it, see `watchForTrouble`.
for (const out of [process.stdout, process.stderr]) out.on("error", () => {});
process.on("uncaughtException", (error) => console.error("[Terminal] Error in the shells' process:", error));
process.on("unhandledRejection", (error) => console.error("[Terminal] Error in the shells' process:", error));
