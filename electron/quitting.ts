import { app } from "electron";

type Task = { needed: () => boolean; finish: () => Promise<unknown> };
const tasks: Task[] = [];
let state: "running" | "finishing" | "finished" = "running";

function hold(event: { preventDefault(): void }) {
  if (state === "finished") return;
  if (state === "running") {
    const open = tasks.filter(({ needed }) => needed());
    if (!open.length) return;
    state = "finishing";
    void Promise.allSettled(open.map(({ finish }) => finish())).then(() => {
      state = "finished";
      app.quit();
    });
  }
  event.preventDefault();
}

/** What has to be done before the app ends. It ends once everything is, also when it is told to quit again meanwhile. */
export function finishBeforeQuit(needed: () => boolean, finish: () => Promise<unknown>) {
  if (!tasks.length) app.on("will-quit", hold);
  tasks.push({ needed, finish });
}
