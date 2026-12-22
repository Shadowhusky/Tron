import { defaultsFor } from "../../src/constants/hotkeys";
import type { HotkeyMap } from "../../src/types";

const HERE = defaultsFor(process.platform === "darwin");
const NAMES: Record<string, string> = { ctrl: "Control", arrowup: "ArrowUp", arrowdown: "ArrowDown", arrowleft: "ArrowLeft", arrowright: "ArrowRight" };

/** The app's own shortcut on this system, as Playwright writes it. */
export const keyOf = (action: keyof HotkeyMap) =>
  HERE[action].split("+").map((key) => NAMES[key] ?? key[0].toUpperCase() + key.slice(1)).join("+");
