/** Program Status Protocol, revision 0.4: programs say themselves whether they work, wait or are done (OSC 7501). */

export type StatusState = "idle" | "working" | "done" | "blocked" | "error";
export type BlockedKind = "permission" | "question" | "auth";

export interface StatusReport {
  /** Empty for the program itself, otherwise a path such as `task/3`. */
  id: string;
  state: StatusState | "clear";
  kind?: BlockedKind;
  progress?: number;
  app?: string;
  title?: string;
  msg?: string;
}

export interface StatusRecord extends StatusReport {
  state: StatusState;
}

/** What a terminal shows of its records. Texts are untrusted and already made plain. */
export interface ProgramStatus {
  state: StatusState;
  kind?: BlockedKind;
  title?: string;
  app?: string;
}

export const STATUS_ANSWER = "\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\";

const STATES = new Set(["idle", "working", "done", "blocked", "error", "clear"]);
const KINDS = new Set(["permission", "question", "auth"]);
const ID = /^[A-Za-z0-9_.+-]{1,32}(?:\/[A-Za-z0-9_.+-]{1,32}){0,7}$/;
const LONGEST_ID = 128;
/** What may follow `ESC ] 7501 ;` when the whole sequence, ended by BEL, is at most 4096 bytes. */
const LONGEST_PAYLOAD = 4096 - "\x1b]7501;".length - 1;
const PRINTABLE = /^[\x20-\x7e]*$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}(?:==)?|[A-Za-z0-9+/]{3}=?)?$/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const TEXTS = { title: 192, msg: 2048 } as const;
const MOST_RECORDS = 256;
const utf8 = new TextDecoder("utf-8", { fatal: true });

function decodeText(value: string, mostBytes: number): string | null {
  if (!BASE64.test(value)) return null;
  const bytes = Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
  if (bytes.length > mostBytes) return null;
  try {
    const text = utf8.decode(bytes);
    return CONTROL.test(text) ? null : text;
  } catch {
    return null;
  }
}

/** A report, the support query, or null for anything malformed, which is dropped whole. */
export function parseStatus(payload: string): StatusReport | "query" | null {
  if (payload === "?") return "query";
  if (payload.length > LONGEST_PAYLOAD || !PRINTABLE.test(payload)) return null;
  const fields = new Map<string, string>();
  for (const pair of payload.split(":")) {
    const at = pair.indexOf("=");
    if (at < 1 || fields.has(pair.slice(0, at))) return null;
    fields.set(pair.slice(0, at), pair.slice(at + 1));
  }
  const state = fields.get("state");
  if (!state || !STATES.has(state)) return null;
  const report: StatusReport = { id: "", state: state as StatusReport["state"] };

  const id = fields.get("id");
  if (id !== undefined) {
    if (!ID.test(id) || id.length > LONGEST_ID) return null;
    report.id = id;
  }
  const kind = fields.get("kind");
  if (kind !== undefined) {
    if (!KINDS.has(kind)) return null;
    if (state === "blocked") report.kind = kind as BlockedKind;
  }
  const progress = fields.get("progress");
  if (progress !== undefined) {
    if (!/^\d{1,3}$/.test(progress) || Number(progress) > 100) return null;
    report.progress = Number(progress);
  }
  const app = fields.get("app");
  if (app) report.app = app;
  for (const key of ["title", "msg"] as const) {
    const value = fields.get(key);
    if (value === undefined) continue;
    const text = decodeText(value, TEXTS[key]);
    if (text === null) return null;
    if (text) report[key] = text;
  }
  return report;
}

/** The records of one terminal, newest report last. */
export function createStatusRecords() {
  const records = new Map<string, StatusRecord>();
  return {
    report(report: StatusReport) {
      if (report.state === "clear") {
        for (const id of [...records.keys()]) {
          if (!report.id || id === report.id || id.startsWith(`${report.id}/`)) records.delete(id);
        }
        return;
      }
      records.delete(report.id);
      records.set(report.id, { ...report, state: report.state });
      if (records.size > MOST_RECORDS) records.delete(records.keys().next().value!);
    },
    /** The program ended or a prompt came back: what it was doing is over, what it finished stays. */
    end() {
      for (const [id, record] of records) if (record.state !== "done" && record.state !== "error") records.delete(id);
    },
    reset() {
      records.clear();
    },
    list(): StatusRecord[] {
      return [...records.values()];
    },
  };
}

/** Text from a program, safe to show: one line, without marks that turn its direction, clipped. */
export function plainLine(text: string, most: number): string {
  const line = text
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(line);
  return chars.length > most ? `${chars.slice(0, most - 1).join("")}…` : line;
}

/** One status for the terminal: someone waiting comes first, then work, then what the program says about itself. */
export function summarize(records: StatusRecord[]): ProgramStatus | null {
  const newest = (test: (record: StatusRecord) => unknown) => [...records].reverse().find(test);
  const root = records.find((record) => !record.id);
  const lead = newest((record) => record.state === "blocked") ?? newest((record) => record.state === "working") ?? root ?? records.at(-1);
  if (!lead) return null;
  const title = root?.title ?? newest((record) => record.title)?.title;
  const app = root?.app ?? newest((record) => record.app)?.app;
  return {
    state: lead.state,
    ...(lead.kind && { kind: lead.kind }),
    ...(title && { title: plainLine(title, 60) }),
    ...(app && { app: plainLine(app, 32) }),
  };
}
