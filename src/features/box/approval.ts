import type { ApprovalKind } from "../../types";
import { classifyCommand } from "../../utils/dangerousCommand";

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
  yes: "Run" | "Allow" | "Start";
}

/** A file inside the folder of the session is named from there. */
function fromFolder(path: string, cwd = ""): string {
  const folder = cwd.replace(/[\\/]+$/, "");
  const inside = folder && path.startsWith(folder) && /^[\\/]/.test(path.slice(folder.length)) && !/(^|[\\/])\.\.([\\/]|$)/.test(path);
  return inside ? path.slice(folder.length + 1) : path;
}

const KEYS_ONLY = /^(\[[^\]]+\])+$/;

/** Puts what the agent wants to do into words. `machine` is named when it is not this computer. */
export function describeApproval(request: string, kind: ApprovalKind, machine: string | null, cwd?: string): Approval {
  const risk = classifyCommand(request);
  const base = { danger: risk?.level === "danger", lasting: risk?.level !== "danger", reason: risk?.reason };
  const where = machine ? ` on ${machine}` : "";

  if (kind === "file") {
    const [, verb, path] = /^(Write|Edit) file: ([\s\S]+)$/.exec(request) ?? [];
    if (path) return { ...base, title: `${verb === "Write" ? "Write" : "Change"} this file${where}?`, code: fromFolder(path, cwd), yes: "Allow" };
  }
  if (kind === "keys") {
    if (KEYS_ONLY.test(request)) {
      const keys = request.slice(1, -1).split("][").join(", ");
      return { ...base, title: `Press ${keys} in the terminal?`, yes: "Allow" };
    }
    return { ...base, title: "Type this into the terminal?", code: request, yes: "Allow" };
  }
  if (kind === "plan") return { ...base, title: "Start on this plan?", lasting: false, yes: "Start" };
  if (kind === "tool") {
    const [, who, verb, what] = /^(.+?) wants to (write|edit|fetch) ([\s\S]+)$/.exec(request) ?? [];
    if (what) return { ...base, title: `Let ${who} ${verb} this${verb === "fetch" ? " page" : " file"}?`, code: what, yes: "Allow" };
    return { ...base, title: `${request}.`, yes: "Allow" };
  }
  return { ...base, title: machine ? `Run this${where}?` : "Run this command?", code: request, yes: "Run" };
}
