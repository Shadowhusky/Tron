/**
 * For the first start after an update from a Tron before 1.15, which did not note what ran (see shared/comebacks.cjs).
 *
 * Resolve the EXACT session id of an AI CLI (Claude Code / Codex) that was
 * running in a terminal pane, by fingerprinting the pane's restored transcript
 * against the CLI's own on-disk session store. A resume is only attempted on a
 * confident unique match; anything ambiguous returns null and the caller does
 * nothing.
 *
 * Store layouts (verified against real installs):
 * - Claude Code: ~/.claude/projects/<cwd with non-alphanumerics → "-">/<uuid>.jsonl
 *   (filename is the session id)
 * - Codex: ~/.codex/sessions/YYYY/MM/DD/rollout-<ts>-<uuid>.jsonl, first line
 *   {"type":"session_meta","payload":{"id","cwd",…}}
 */
import { app, ipcMain } from "electron";
import * as fs from "fs";
import * as path from "path";
import * as os from "os";

const MAX_CANDIDATES = 10;
const TAIL_BYTES = 2_000_000;
const MAX_ROLLOUT_SCAN = 60;

function readSlice(filePath: string, bytes: number, fromEnd: boolean): string {
  const fd = fs.openSync(filePath, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, fromEnd ? size - len : 0);
    return buf.toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

/** Count how many transcript fragments appear in a session file. Fragments
 *  are plain text; the file stores JSON strings, so search the escaped form. */
function scoreFile(filePath: string, fragments: string[]): number {
  let content: string;
  try { content = readSlice(filePath, TAIL_BYTES, true); } catch { return 0; }
  let hits = 0;
  for (const frag of fragments) {
    const escaped = JSON.stringify(frag).slice(1, -1);
    if (content.includes(escaped)) hits++;
  }
  return hits;
}

/** Confident-or-nothing pick: the winner needs enough absolute hits AND clear
 *  separation from the runner-up (shared build output can cross-match). */
function pickConfident(scored: { id: string; hits: number }[], fragmentCount: number): string | null {
  if (fragmentCount < 2) return null;
  const sorted = [...scored].sort((a, b) => b.hits - a.hits);
  const best = sorted[0];
  if (!best) return null;
  const second = sorted[1]?.hits ?? 0;
  if (best.hits < Math.min(3, fragmentCount)) return null;
  if (best.hits < second * 2 || best.hits - second < 2) return null;
  return best.id;
}

function findClaudeSession(cwd: string, fragments: string[]): string | null {
  const dirName = cwd.replace(/[^a-zA-Z0-9]/g, "-");
  const dir = path.join(os.homedir(), ".claude", "projects", dirName);
  let candidates: { id: string; file: string; mtime: number }[];
  try {
    candidates = fs.readdirSync(dir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => {
        const file = path.join(dir, f);
        return { id: f.slice(0, -6), file, mtime: fs.statSync(file).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, MAX_CANDIDATES);
  } catch { return null; } // no store / never ran claude here
  const scored = candidates.map((c) => ({ id: c.id, hits: scoreFile(c.file, fragments) }));
  return pickConfident(scored, fragments.length);
}

/** Parse id+cwd out of a rollout file's session_meta first line. The line can
 *  be large (inlined base instructions), so fall back to a regex scan when the
 *  first newline is beyond the head read. */
function readRolloutMeta(filePath: string): { id: string; cwd: string } | null {
  let head: string;
  try { head = readSlice(filePath, 65536, false); } catch { return null; }
  const nl = head.indexOf("\n");
  if (nl > -1) {
    try {
      const meta = JSON.parse(head.slice(0, nl));
      if (meta?.type === "session_meta" && meta.payload?.id && meta.payload?.cwd) {
        return { id: meta.payload.id, cwd: meta.payload.cwd };
      }
      return null;
    } catch { /* fall through to regex */ }
  }
  const m = head.match(/"type":"session_meta".*?"id":"([0-9a-fA-F-]{16,64})".*?"cwd":"((?:[^"\\]|\\.)*)"/);
  if (!m) return null;
  try { return { id: m[1], cwd: JSON.parse(`"${m[2]}"`) }; } catch { return null; }
}

function findCodexSession(cwd: string, fragments: string[]): string | null {
  const root = path.join(os.homedir(), ".codex", "sessions");
  const rollouts: { file: string; mtime: number }[] = [];
  try {
    const dateDirs = (dir: string, re: RegExp) =>
      fs.readdirSync(dir).filter((d) => re.test(d)).sort().reverse();
    outer:
    for (const y of dateDirs(root, /^\d{4}$/)) {
      for (const m of dateDirs(path.join(root, y), /^\d{2}$/)) {
        for (const d of dateDirs(path.join(root, y, m), /^\d{2}$/)) {
          const dayDir = path.join(root, y, m, d);
          for (const f of fs.readdirSync(dayDir)) {
            if (f.startsWith("rollout-") && f.endsWith(".jsonl")) {
              const file = path.join(dayDir, f);
              rollouts.push({ file, mtime: fs.statSync(file).mtimeMs });
            }
          }
          if (rollouts.length >= MAX_ROLLOUT_SCAN) break outer;
        }
      }
    }
  } catch { return null; }

  const candidates: { id: string; file: string }[] = [];
  for (const r of rollouts.sort((a, b) => b.mtime - a.mtime)) {
    if (candidates.length >= MAX_CANDIDATES) break;
    const meta = readRolloutMeta(r.file);
    if (meta && meta.cwd === cwd) candidates.push({ id: meta.id, file: r.file });
  }
  const scored = candidates.map((c) => ({ id: c.id, hits: scoreFile(c.file, fragments) }));
  return pickConfident(scored, fragments.length);
}

export function registerAgentSessionHandlers() {
  const isKnown = fs.existsSync(path.join(app.getPath("userData"), "comebacks.json"));
  ipcMain.handle("agent.findResumeSession", (_event, req: { brand?: string; cwd?: string; fragments?: unknown }) => {
    const { brand, cwd } = req || {};
    const fragments = Array.isArray(req?.fragments)
      ? req.fragments.filter((f): f is string => typeof f === "string" && f.length >= 8).slice(0, 16)
      : [];
    if (isKnown || !cwd || fragments.length < 2) return null;
    try {
      const sessionId =
        brand === "claude" ? findClaudeSession(cwd, fragments)
        : brand === "codex" ? findCodexSession(cwd, fragments)
        : null;
      return sessionId ? { sessionId } : null;
    } catch {
      return null;
    }
  });
}
