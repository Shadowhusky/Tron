import type { ApprovalKind } from "../../types";
import { classifyCommand, classifyTool } from "../../utils/dangerousCommand";

export interface Approval {
  title: string;
  /** What will run, be written or be typed. */
  code?: string;
  /** Why it deserves a second look. */
  reason?: string;
  /** Asked twice, and never allowed for good. */
  danger: boolean;
  /** Can be allowed for the rest of the session. */
  lasting: boolean;
  yes: "Run" | "Allow" | "Start" | "Stop";
  /** What a tool gets, name by name. */
  facts?: [string, string][];
  /** It happens on the computer that runs Tron, whatever machine the session is on. */
  here?: boolean;
}

/** A file inside the folder of the session is named from there. */
function fromFolder(path: string, cwd = ""): string {
  const folder = cwd.replace(/[\\/]+$/, "");
  const inside = folder && path.startsWith(folder) && /^[\\/]/.test(path.slice(folder.length)) && !/(^|[\\/])\.\.([\\/]|$)/.test(path);
  return inside ? path.slice(folder.length + 1) : path;
}

/** "[Ctrl+C][Enter]" as "Ctrl+C, Enter". Null when there is text among the keys. */
export const keysIn = (request: string) => (/^(\[[^\]]+\])+$/.test(request) ? request.slice(1, -1).split("][").join(", ") : null);

/** Asked for the end of something that nobody can name. */
export const NAMELESS = "?";

/** Letters that are not seen, or that turn text around, are written out. */
export const visible = (text: string) =>
  text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (letter) => (letter === "\n" || letter === "\t" ? letter : `\\u{${letter.codePointAt(0)!.toString(16)}}`));

/** Short values on one line, longer ones spread out so that they can be read. */
const written = (value: unknown) => {
  if (typeof value === "string") return value;
  const flat = JSON.stringify(value) ?? String(value);
  return flat.length <= 80 ? flat : JSON.stringify(value, null, 2);
};

/** The tool's own name and its server. Titles and descriptions come from the server, so they are not part of the question. */
function toolUse(request: string): Approval | null {
  try {
    const { server, tool, args } = JSON.parse(request);
    if (typeof server !== "string" || typeof tool !== "string") return null;
    const facts = Object.entries((args ?? {}) as Record<string, unknown>).map(([name, value]): [string, string] => [visible(name), visible(written(value))]);
    const risk = classifyTool(tool, args);
    const danger = risk?.level === "danger";
    return { title: `Use ${visible(tool)} from ${visible(server)}?`, facts, danger, lasting: !danger, reason: risk?.reason, here: true, yes: "Allow" };
  } catch {
    return null;
  }
}

/** Puts what the agent wants to do into words. `machine` is named when it is not this computer, `place` when there are several terminals. */
export function describeApproval(request: string, kind: ApprovalKind, machine: string | null, cwd?: string, place?: string): Approval {
  const risk = classifyCommand(request);
  const base = { danger: risk?.level === "danger", lasting: risk?.level !== "danger", reason: risk?.reason };
  const where = machine ? ` on ${machine}` : "";

  if (kind === "file") {
    const [, verb, path] = /^(Write|Edit) file: ([\s\S]+)$/.exec(request) ?? [];
    if (path) return { ...base, title: `${verb === "Write" ? "Write" : "Change"} this file${where}?`, code: fromFolder(path, cwd), yes: "Allow" };
  }
  if (kind === "keys") {
    const keys = keysIn(request);
    const there = place ? `“${visible(place)}”` : "the terminal";
    if (keys) return { ...base, title: `Press ${keys} in ${there}?`, yes: "Allow" };
    return { ...base, title: `Type this into ${there}?`, code: request, yes: "Allow" };
  }
  if (kind === "stop") {
    const isKnown = request !== NAMELESS;
    return { ...base, title: `Stop ${isKnown ? "this program" : "what runs in the terminal"}${where}?`, code: isKnown ? request : undefined, yes: "Stop" };
  }
  if (kind === "plan") return { ...base, title: "Start on this plan?", lasting: false, yes: "Start" };
  if (kind === "use") {
    const use = toolUse(request);
    if (use) return use;
  }
  if (kind === "tool") {
    const [, who, verb, what] = /^(.+?) wants to (write|edit|fetch) ([\s\S]+)$/.exec(request) ?? [];
    if (what) return { ...base, title: `Let ${who} ${verb} this${verb === "fetch" ? " page" : " file"}?`, code: what, yes: "Allow" };
    return { ...base, title: `${request}.`, yes: "Allow" };
  }
  const title = kind === "beside" ? `Run this${where}${machine ? "," : ""} in a terminal of its own?` : machine ? `Run this${where}?` : "Run this command?";
  return { ...base, title, code: request, yes: "Run" };
}
