import fs from "fs";
import path from "path";
import { dataDir, keptFile } from "./storage.js";

const kept = keptFile<Record<string, string>>("session-owners.json");
/** After a restart a session can only be asked for while its history is there. */
const isLeft = (id: string) => fs.existsSync(path.join(dataDir, "terminal-history", `${id}.txt`));

/** Which device opened a session or started a run. */
const owners = new Map<string, string>(Object.entries(kept.peek() ?? {}).filter(([id]) => isLeft(id)));

/** `lasting` is for sessions, whose history outlives them. */
export function claim(id: string, device: string, lasting = true) {
  if (owners.get(id) === device) return;
  owners.set(id, device);
  if (!lasting) return;
  const isKept = ([other]: [string, string]) => owners.has(other) || isLeft(other);
  void kept.update((all = {}) => ({ ...Object.fromEntries(Object.entries(all).filter(isKept)), [id]: device }));
}

export const letGo = (id: string) => void owners.delete(id);

export const isOwn = (device: string, id: string) => owners.get(id) === device;

const NAMES = ["id", "sessionId", "reconnectId", "newId", "runId"];
/** The sessions and runs a message can be about. */
function named(data: unknown): string[] {
  if (typeof data === "string") return [data];
  if (!data || typeof data !== "object") return [];
  return NAMES.map((name) => (data as Record<string, unknown>)[name]).filter((id): id is string => typeof id === "string");
}

/** A device reaches what is its own, and what nobody has. */
export const mayReach = (device: string, data: unknown) => named(data).every((id) => (owners.get(id) ?? device) === device);

/** Ids of sessions become names of files. */
export function areSessionIds(channel: string, data: unknown) {
  if (!/^(terminal|ssh)\./.test(channel) || channel === "terminal.checkCommand") return true;
  const { sessionId, reconnectId, newId } = (data ?? {}) as Record<string, unknown>;
  return [typeof data === "string" ? data : undefined, sessionId, reconnectId, newId].every((id) => id === undefined || id === null || (typeof id === "string" && /^[\w-]{0,80}$/.test(id)));
}
