import { EventEmitter } from "node:events";
import { inApp } from "./desktop.js";

/** "wake" with the time a connection has to answer, once each time this computer is back from sleep. */
export const power = new EventEmitter();

let woke = 0;
export function wake(within: number) {
  if (Date.now() - woke < 10_000) return;
  woke = Date.now();
  power.emit("wake", within);
}

// The app says when the computer wakes, and only once it has a network again. On its own a server sees
// its clock jump, because timers stand still in sleep, and it cannot tell when the network is back.
let tick = Date.now();
if (!inApp)
  setInterval(() => {
    const now = Date.now();
    if (now - tick > 30_000) wake(10_000);
    tick = now;
  }, 10_000).unref();
