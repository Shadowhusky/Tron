import { ipcMain } from "electron";
import { Checks, type Asked, type Followed } from "../../shared/checks.cjs";
import { plainFolder } from "../plainFolder";
import { sshSessionIds } from "./ssh";
import { getCwd } from "./terminal";

let engine: Checks;
/** `onChange` hears of everything that is followed. */
export const checks = { onChange: (() => {}) as (list: Followed[]) => void };
export const followed = () => engine.list();
export const answerChecks = (asked: Asked) => engine.answer(asked, (id) => (!id || sshSessionIds.has(id) ? null : getCwd(id)));

export function registerChecksHandlers() {
  engine = new Checks({ folder: plainFolder("checks"), tell: (list) => checks.onChange(list), pace: Number(process.env.TRON_TEST_PACE) || 1 });
  void engine.open();
  ipcMain.handle("checks", (_event, asked: Asked) => answerChecks(asked));
}
