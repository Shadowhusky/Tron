import "dotenv/config";
import express from "express";
import compression from "compression";
import http from "http";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { WebSocketServer, WebSocket } from "ws";
import type { Socket } from "net";
import { pipeline } from "stream";
import { execFileSync, execSync } from "child_process";
import { createProxyMiddleware } from "http-proxy-middleware";
import * as terminal from "./handlers/terminal.js";
import * as ai from "./handlers/ai.js";
import {OutputJournal} from "./handlers/replay.js";
import { agentSkill, setAgentSkill } from "../shared/agentSkill.cjs";
import computer from "../shared/computer.cjs";
import connections from "../shared/connections.cjs";
import * as fileTools from "../shared/fileTools.cjs";
import project from "../shared/project.cjs";
import * as shellWords from "../shared/shellWords.cjs";
import * as ssh from "./handlers/ssh.js";
import { CliAgentManager } from "./handlers/cliAgentCore.js";
import { createChanges } from "./handlers/changes.js";
import { createChecks } from "./handlers/checks.js";
import { probeBrowserUrl } from "./handlers/browserProbe.js";
import { addressesOf, inContainer, invitation } from "./addresses.js";
import { callDevices } from "./callDevices.js";
import { answerApp, askApp, inApp } from "./desktop.js";
import type { Device } from "./devices.js";
import { firstWords, KNOWN_AT, openDoor } from "./door.js";
import { changeSettings, settingsWith, withItsKey, withKey } from "./lent.js";
import { placeOf, Ports } from "./ports.js";
import { certificateSource, keepCertificate, openFront } from "./secure.js";
import { mayConnect } from "./origin.js";
import { areSessionIds, claim, isOwn, letGo, mayReach } from "./owners.js";
import { convert, dropOld, forget, pageFor, pageOf, partsOf, putAway, settingsOf, touch } from "./pages.js";
import { brokenFiles, dataDir, keptFile, keychainState } from "./storage.js";
import { handleMcp, stopTools } from "./handlers/mcp.js";
import { power, wake } from "./power.js";
import { appListed, askAboutApp, away as awayFromApp, bringToApp, connectInApp, createInApp, forwardInApp, isSaid, keepInApp, lastSaidInApp, letGoAll, machineOf, opened, opens, pictureInApp, serveAppSessions, tellAboutApp, withSecrets } from "./elsewhere.js";
import files from "../shared/files.cjs";
import { awayFrom } from "../shared/folderAway.cjs";
import type { Followed } from "../shared/checks.cjs";
import type { Waiting } from "../shared/goesOn.cjs";
import { setLanguage } from "../shared/language.cjs";
import stores from "../shared/stores.cjs";

setLanguage();

const cliAgents = new CliAgentManager();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.TRON_PORT) || 3888;
const HOST = process.env.TRON_HOST || "0.0.0.0";
const DEV_VITE_PORT = Number(process.env.PORT) || 5173;
const isDev = process.argv.includes("--dev") || process.env.TRON_DEV === "true";

// Deployment mode: "local" (default), "gateway" (cloud/hosted, node-pty optional)
type ServerMode = "local" | "gateway";
const serverMode: ServerMode =
  (process.env.TRON_MODE as ServerMode) ||
  (process.argv.includes("--gateway") ? "gateway" : "local");

// SSH-only restriction: blocks local terminal, file ops, server shell access.
// Gateway defaults to true; explicit env var overrides either way.
const sshOnly: boolean = (() => {
  const env = process.env.TRON_SSH_ONLY?.toLowerCase();
  if (env === "true" || env === "1") return true;
  if (env === "false" || env === "0") return false;
  if (process.argv.includes("--ssh-only")) return true;
  // Gateway defaults to SSH-only unless explicitly disabled
  return serverMode === "gateway";
})();

console.log(`[Tron Web] Mode: ${serverMode}${sshOnly ? " (SSH-only)" : ""}`);

type Rows = Record<string, unknown>[];
// Shared with the app, so that every device sees the same.
const savedTabs = keptFile<Rows>("saved-tabs.json");
const remoteProfiles = keptFile<Rows>("remote-servers.json");
const changes = createChanges(dataDir);
const checks = createChecks(dataDir, () => tellFollowed());

/** What its pages run. One that runs something else has been open since before an update of Tron. */
function programOfPages() {
  try {
    return /assets\/(index-[\w-]+)\.js/.exec(fs.readFileSync(path.join(__dirname, "../dist-react/index.html"), "utf8"))?.[1];
  } catch {
    return undefined;
  }
}
const greeting = { mode: serverMode, sshOnly, host: sshOnly ? undefined : computer.computerName(), app: inApp, program: isDev ? undefined : programOfPages() };
const door = openDoor({ gateway: serverMode === "gateway", greeting, onJoin: ({ id, name }) => tellDevices({ id, name }) });
/** What one device opened is no other's: where they sign in, and in a gateway, which several people use. */
const keepsApart = !!door.gate.needs || serverMode === "gateway";
for (const note of door.gate.notes) console.log(`[Tron Web] ${note}`);

/** Nobody is served before the files of older versions are in their new places. */
const ready = convert()
  .then(async () => dropOld(new Set((await door.devices.list()).map(({ id }) => id))))
  .catch((error: Error) => console.error("[Tron Web] Old files could not be converted:", error.message));

const app = express();

// Gzip compression — dramatically reduces JS/CSS bundle transfer size
// Skip compression for AI proxy routes (already streamed from upstream)
app.use(compression({
  filter: (req, res) => {
    if (req.path.startsWith("/api/ai-proxy")) return false;
    return compression.filter(req, res);
  },
}));

const server = http.createServer(app);
const findCertificate = certificateSource(process.env);
const front = findCertificate && openFront(server);
/** What listens at the port. */
const listener = front?.front ?? server;

const refused = new Set<string>();
/** Any web site can send requests here with the browser of somebody who visits it. */
function isAllowed(req: http.IncomingMessage) {
  const { origin, host } = req.headers;
  const forwardedHost = String(req.headers["x-forwarded-host"] ?? "").split(",")[0].trim();
  if (mayConnect({ origin, host, forwardedHost, allowed: process.env.TRON_ORIGINS })) return true;
  if (origin && refused.size < 20 && !refused.has(origin)) {
    refused.add(origin);
    console.warn(`[Tron Web] Refused a connection from ${origin}. To allow it, set TRON_ORIGINS=${origin}`);
  }
  return false;
}

app.post(KNOWN_AT, door.know);
app.use("/api", (req, res, next) => void (isAllowed(req) ? next() : res.status(403).json({ error: "This page may not use Tron." })), door.guard);

// ---------------------------------------------------------------------------
// Web search/fetch helpers — used by both HTTP endpoints and WS invoke handler.
// ---------------------------------------------------------------------------
type SR = { title: string; url: string; snippet: string };
const _stripTags = (s: string) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

// ── Skills (Anthropic Agent Skills format) ──────────────────────────────
//
// Mirrors electron/ipc/skills.ts. Walks .tron/skills, .agents/skills,
// .claude/skills, etc. under cwd + ~ for SKILL.md files; parses YAML
// front-matter (name, description) so the agent gets a discoverable
// list of available skills. Source-of-truth lives in electron/ipc/skills.ts;
// keep these in sync. Tested by hand — no shared module because the
// server lives in a separate tsconfig.

const SKILL_PARENT_DIRS = [
  ".tron/skills",
  ".agents/skills",
  ".claude/skills",
  ".codex/skills",
  ".cursor/skills",
  ".warp/skills",
  ".github/skills",
];

function _parseSkillFrontMatter(text: string): { name?: string; description?: string } {
  if (!text.startsWith("---")) return {};
  const end = text.indexOf("\n---", 3);
  if (end < 0) return {};
  const body = text.slice(3, end).trim();
  const out: { name?: string; description?: string } = {};
  let collecting: "name" | "description" | null = null;
  let collected = "";
  for (const rawLine of body.split(/\r?\n/)) {
    const indented = /^\s+\S/.test(rawLine);
    if (indented && collecting) {
      collected += " " + rawLine.trim();
      continue;
    }
    if (collecting) {
      out[collecting] = collected.replace(/\s+/g, " ").trim();
      collecting = null;
      collected = "";
    }
    const m = rawLine.match(/^(\w+)\s*:\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key !== "name" && key !== "description") continue;
    if (value === "" || value === ">" || value === "|") {
      collecting = key as "name" | "description";
      collected = "";
      continue;
    }
    out[key as "name" | "description"] = value.replace(/^["']|["']$/g, "");
  }
  if (collecting) out[collecting] = collected.replace(/\s+/g, " ").trim();
  return out;
}

interface DiscoveredSkill {
  name: string;
  description: string;
  path: string;
  source: string;
}

function _discoverInParent(parent: string, source: string): DiscoveredSkill[] {
  const out: DiscoveredSkill[] = [];
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(parent, { withFileTypes: true }); }
  catch { return out; }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillDir = path.join(parent, entry.name);
    const skillFile = ["SKILL.md", "skill.md", "Skill.md"]
      .map((n) => path.join(skillDir, n))
      .find((p) => fs.existsSync(p));
    if (!skillFile) continue;
    let content: string;
    try { content = fs.readFileSync(skillFile, "utf-8"); }
    catch { continue; }
    const fm = _parseSkillFrontMatter(content);
    out.push({
      name: fm.name || entry.name,
      description: fm.description || "",
      path: skillFile,
      source,
    });
  }
  return out;
}

function discoverSkills(cwd?: string): DiscoveredSkill[] {
  const home = os.homedir();
  const projectRoot = cwd || process.cwd();
  const seen = new Map<string, DiscoveredSkill>();
  for (const sub of SKILL_PARENT_DIRS) {
    for (const skill of _discoverInParent(path.join(projectRoot, sub), sub)) {
      if (!seen.has(skill.name)) seen.set(skill.name, skill);
    }
  }
  for (const sub of SKILL_PARENT_DIRS) {
    for (const skill of _discoverInParent(path.join(home, sub), `~/${sub}`)) {
      if (!seen.has(skill.name)) seen.set(skill.name, skill);
    }
  }
  return [...seen.values()];
}

function readSkill(filePath: string): { success: boolean; content?: string; error?: string } {
  try {
    const stat = fs.statSync(filePath);
    if (stat.size > 256 * 1024) {
      return { success: false, error: `Skill file too large (${stat.size} bytes; max 256KB)` };
    }
    return { success: true, content: fs.readFileSync(filePath, "utf-8") };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

/**
 * Mirrors electron/ipc/web.ts. Keyless search backends all rate-limit
 * scrapers, so this is best-effort — the important part is reporting
 * `failure: "blocked"` (every backend refused) distinctly from an
 * genuinely empty result set, so the agent stops searching instead of
 * rewording its query against a dead service (log 39172cb246).
 */
async function webSearchImpl(
  q: string,
): Promise<{ results: SR[]; error?: string; failure?: "blocked" | "empty" }> {
  if (!q) return { results: [], failure: "empty" };

  const UA =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
  const isBlocked = (status: number, html: string) => {
    if (status === 429 || status === 403 || status === 202) return true;
    const head = html.slice(0, 4000);
    return /<title>\s*captcha/i.test(head)
      || /detected an anomaly|unusual traffic|are you a robot|pow captcha/i.test(head);
  };
  const decodeDdg = (href: string) => {
    let url = href;
    const m = url.match(/[?&]uddg=([^&]+)/);
    if (m) { try { url = decodeURIComponent(m[1]); } catch { /* keep */ } }
    return url.startsWith("//") ? "https:" + url : url;
  };

  // A backend "answered" only if it returned a parseable page. If none did
  // (blocked, timed out, or transport error) search is unavailable.
  let answered = 0;

  const apiKey = process.env.BRAVE_SEARCH_API_KEY || "";
  if (apiKey) {
    try {
      const r = await fetch(
        `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=7`,
        { headers: { Accept: "application/json", "X-Subscription-Token": apiKey }, signal: AbortSignal.timeout(8000) },
      );
      if (r.ok) {
        answered++;
        const j: any = await r.json();
        const results: SR[] = (j?.web?.results || []).slice(0, 7).map((x: any) => ({
          title: _stripTags(x.title || ""), url: x.url || "",
          snippet: _stripTags(x.description || "").slice(0, 300),
        })).filter((x: SR) => x.title && x.url);
        if (results.length > 0) return { results };
      }
    } catch { /* fall through */ }
  }

  // DuckDuckGo lite — note class='result-link' uses SINGLE quotes
  try {
    const r = await fetch("https://lite.duckduckgo.com/lite/", {
      method: "POST",
      headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ q }).toString(),
      signal: AbortSignal.timeout(8000),
    });
    const html = await r.text();
    if (!isBlocked(r.status, html)) {
      answered++;
      const links = [...html.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/g)];
      const snips = [...html.matchAll(/<td[^>]*class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/g)]
        .map((m) => _stripTags(m[1]));
      const results: SR[] = [];
      links.forEach((m, i) => {
        const url = decodeDdg(m[1]);
        const title = _stripTags(m[2]);
        if (title && /^https?:\/\//.test(url)) {
          results.push({ title, url, snippet: (snips[i] || "").slice(0, 300) });
        }
      });
      if (results.length > 0) return { results: results.slice(0, 7) };
    }
  } catch { /* fall through */ }

  // Brave HTML scrape
  try {
    const r = await fetch(`https://search.brave.com/search?q=${encodeURIComponent(q)}`, {
      headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml" },
      signal: AbortSignal.timeout(8000), redirect: "follow",
    });
    const html = await r.text();
    if (!isBlocked(r.status, html)) {
      answered++;
      const results: SR[] = [];
      for (const block of html.split(/class="snippet[\s"]/).slice(1, 12)) {
        const urlMatch = block.match(/href="(https?:\/\/[^"]+)"/);
        const titleMatch = block.match(/class="[^"]*snippet-title[^"]*"[^>]*>([\s\S]*?)<\/div>/)
          || block.match(/class="title[^"]*"[^>]*>([\s\S]*?)<\/div>/);
        const descMatch = block.match(/class="snippet-description[^"]*"[^>]*>([\s\S]*?)<\/p>/);
        if (!urlMatch || !titleMatch) continue;
        const url = urlMatch[1];
        const title = _stripTags(titleMatch[1]);
        if (!title || url.includes("brave.com") || url.includes("imgs.search")) continue;
        results.push({ title, url, snippet: descMatch ? _stripTags(descMatch[1]).slice(0, 300) : "" });
        if (results.length >= 7) break;
      }
      if (results.length > 0) return { results };
    }
  } catch { /* fall through */ }

  if (answered === 0) {
    return { results: [], failure: "blocked", error: "All search backends are rate-limited, blocked, or unreachable." };
  }
  return { results: [], failure: "empty" };
}

async function webFetchImpl(url: string): Promise<{ content: string; error?: string; url?: string; truncated?: boolean }> {
  if (!url) return { content: "", error: "No URL provided" };
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { content: "", error: "Only http/https URLs allowed" };
    }
    const resp = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "text/html,text/plain,application/json,*/*",
      },
      signal: AbortSignal.timeout(10000),
      redirect: "follow",
    });
    const contentType = resp.headers.get("content-type") || "";
    let text: string;
    if (contentType.includes("json")) {
      const json = await resp.json();
      text = JSON.stringify(json, null, 2);
    } else if (contentType.includes("html")) {
      const html = await resp.text();
      text = html
        .replace(/<script[\s\S]*?<\/script>/gi, "")
        .replace(/<style[\s\S]*?<\/style>/gi, "")
        .replace(/<nav[\s\S]*?<\/nav>/gi, "")
        .replace(/<header[\s\S]*?<\/header>/gi, "")
        .replace(/<footer[\s\S]*?<\/footer>/gi, "")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/\s+/g, " ")
        .trim();
    } else {
      text = await resp.text();
    }
    const MAX_LEN = 15000;
    const isTruncated = text.length > MAX_LEN;
    return {
      content: isTruncated ? text.slice(0, MAX_LEN) + "\n...(truncated)" : text,
      url: resp.url,
      truncated: isTruncated,
    };
  } catch (err: any) {
    return { content: "", error: err.message };
  }
}

// ---------------------------------------------------------------------------
// AI provider HTTP proxy — routes browser requests to AI providers through
// the server, avoiding CORS issues (cloud providers like Anthropic block
// browser-origin requests) and auth issues for local providers.
// Client sends: POST /api/ai-proxy/v1/chat/completions
//               Header X-Target-Base: http://127.0.0.1:1234
// Server fetches: http://127.0.0.1:1234/v1/chat/completions and pipes back.
// ---------------------------------------------------------------------------

import { Readable } from "stream";

// Use express.raw() to forward body bytes as-is — avoids JSON parse/re-serialize issues
// As much as providers take, since pictures go along.
app.all("/api/ai-proxy/{*path}", express.raw({ type: "*/*", limit: "50mb" }), async (req, res) => {
  const targetBase = req.headers["x-target-base"] as string;
  if (!targetBase) {
    res.status(400).json({ error: "Missing X-Target-Base header" });
    return;
  }

  let parsedBase: URL;
  try {
    parsedBase = new URL(targetBase);
  } catch {
    res.status(400).json({ error: "Invalid X-Target-Base URL" });
    return;
  }

  // Only allow http/https schemes to prevent SSRF to internal protocols
  if (parsedBase.protocol !== "http:" && parsedBase.protocol !== "https:") {
    res.status(403).json({ error: "Proxy only allows http/https targets" });
    return;
  }

  const proxyPath = req.path.replace(/^\/api\/ai-proxy/, "") || "/";
  let targetUrl = `${targetBase.replace(/\/+$/, "")}${proxyPath}${new URL(req.originalUrl,"http://localhost").search}`;

  try {
    // Forward all headers except hop-by-hop and internal proxy headers
    const skipHeaders = new Set(["cookie", "host", "connection", "keep-alive", "transfer-encoding", "x-target-base", "origin", "referer", "accept-encoding"]);
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers)) {
      if (!skipHeaders.has(key) && typeof value === "string") {
        headers[key] = value;
      }
    }

    try {
      targetUrl = await withKey(targetUrl, targetBase);
      for (const name of ["authorization", "x-api-key"]) if (headers[name]) headers[name] = await withKey(headers[name], targetBase);
    } catch (error) {
      return void res.status(401).json({ error: { message: (error as Error).message } });
    }

    const init: RequestInit = { method: req.method, headers };
    if (req.method !== "GET" && req.method !== "HEAD" && req.body && (req.body as Buffer).length > 0) {
      init.body = new Uint8Array(req.body as Buffer);
    }

    const upstream = new AbortController();
    res.once("close",()=>{if(!res.writableEnded)upstream.abort()});
    const response = await fetch(targetUrl, {...init,signal:upstream.signal,redirect:"error"});
    res.status(response.status);

    // Forward response headers
    for (const [key, value] of response.headers.entries()) {
      if (["content-type","retry-after","cache-control","x-request-id"].includes(key)) {
        res.setHeader(key, value);
      }
    }

    // For streaming responses (SSE), flush headers immediately so the client
    // receives chunks in real-time instead of buffering until stream ends.
    const isStreaming = response.headers.get("content-type")?.includes("text/event-stream") ||
      response.headers.get("transfer-encoding") === "chunked";
    if (isStreaming) {
      res.flushHeaders();
    }

    if (response.body) {
      let readable: Readable;
      try {
        readable = Readable.fromWeb(response.body as any);
      } catch (err: any) {
        if (!res.headersSent) {
          res.status(502).json({ error: "Stream conversion error" });
        } else if (!res.writableEnded) {
          res.end();
        }
        return;
      }

      // Use pipeline() instead of pipe() for proper stream cleanup and error handling.
      // pipe() leaves streams in broken state on error; pipeline() destroys both ends.
      // This prevents server crashes when clients disconnect mid-stream (SSE/chunked).
      pipeline(readable, res, (err) => {
        if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE") {
          console.error("[AI Proxy] Stream pipeline error:", err.message);
        }
      });
    } else {
      res.end();
    }
  } catch (e: any) {
    if (!res.headersSent) {
      res.status(502).json({ error: e.message || "Proxy error" });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

const bytesOf = (req: express.Request): Buffer => (Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
const isFrom = (res: express.Response) => (client: string) => !res.locals.device || partsOf(client)[0] === res.locals.device;

// What is pasted or dropped in a browser. On the socket, nothing else would get through until it has arrived.
app.post("/api/keep", express.raw({ type: () => true, limit: "26mb" }), async (req, res) => {
  const { sessionId, name } = req.query as Record<string, string | undefined>;
  const { device } = res.locals;
  if (keepsApart && !(device && mayReach(device, { sessionId }))) return void res.status(403).json({ error: "That belongs to another device." });
  try {
    const file = { sessionId, name, bytes: bytesOf(req) };
    res.json({ path: await (keepInApp(file, isFrom(res)) ?? fileTools.keep(file, ssh.sshSessions, sshOnly)) });
  } catch (error) {
    res.status(500).json({ error: (error as Error).message });
  }
});

// The pictures of a conversation, there and back. The app has them, or the file of an agent in the terminal.
const PICTURE = /^image\/(png|jpeg|webp|gif)$/;
app
  .route("/api/picture")
  .get(async (req, res) => {
    const { sessionId = "", at = "" } = req.query as Record<string, string | undefined>;
    const { device } = res.locals;
    const isHere = isSaid(at) && (sessionId === terminal.PAST || !keepsApart || (device && mayReach(device, { sessionId })));
    const picture = (await pictureInApp(sessionId, isFrom(res), at).catch(() => null)) ?? (isHere ? await terminal.saidPicture(sessionId, at) : null);
    if (!picture || !PICTURE.test(picture.mediaType)) return void res.status(404).json({ error: "That picture is gone." });
    res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
    res.type(picture.mediaType).send(Buffer.from(picture.base64, "base64"));
  })
  .post(express.raw({ type: () => true, limit: "26mb" }), async (req, res) => {
    const { sessionId = "", name = "", width, height } = req.query as Record<string, string | undefined>;
    const mediaType = req.headers["content-type"] ?? "";
    if (!PICTURE.test(mediaType)) return void res.status(415).json({ error: "That is no picture." });
    try {
      const picture = { base64: bytesOf(req).toString("base64"), mediaType, name, ...(Number(width) && Number(height) && { width: Number(width), height: Number(height) }) };
      res.json({ at: await bringToApp(sessionId, isFrom(res), picture) });
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

app.use("/api", (_req, res) => void res.status(404).json({ error: "Not found" }));

// Static files or proxy in dev
if (isDev) {
  // In dev mode, proxy HTTP requests to Vite dev server
  app.use(
    createProxyMiddleware({
      target: `http://localhost:${DEV_VITE_PORT}`,
      changeOrigin: true,
      ws: false, // We handle WS ourselves
    })
  );
} else {
  // In production, serve built React assets with caching
  const staticPath = path.join(__dirname, "../dist-react");

  // Hashed assets (JS/CSS) — immutable, cache for 1 year
  app.use("/assets", express.static(path.join(staticPath, "assets"), {
    maxAge: "1y",
    immutable: true,
  }));

  // Direct requests to /index.html must revalidate too. Never cache the
  // SPA shell under a stale or missing hashed chunk's URL.
  app.use("/assets", (_req,res) => {res.setHeader("Cache-Control","no-store");res.sendStatus(404)});
  app.get("/index.html",(_req,res)=>{
    res.setHeader("Cache-Control","private, no-cache");
    res.sendFile("index.html", { root: staticPath });
  });
  // Other static files (favicons, icons) — cache for 1 day
  app.use(express.static(staticPath, {
    maxAge: "1d",
    index: false, // Don't serve index.html from express.static (we handle it below)
  }));

  // SPA fallback — no cache for index.html so updates take effect immediately
  app.get("/{*path}", (_req, res) => {
    res.setHeader("Cache-Control", "private, no-cache");
    res.sendFile("index.html", { root: staticPath });
  });
}

/** What every page asks at its start. It gets the answers along with the greeting, for on the road each way there and back takes long. */
const ASKED_FIRST = ["app.sessions", "ssh.profiles.read", "remote.profiles.read", "sessions.read", "config.read"];

// WebSocket server
const wss = new WebSocketServer({
  server,
  path: "/ws",
  verifyClient: ({ req }: { req: http.IncomingMessage }) => isAllowed(req),
  // A program draws nearly the same again and again. With what was sent before in mind, a tenth of it is left.
  perMessageDeflate: { zlibDeflateOptions: { level: 3, memLevel: 7 } },
});

// Delayed cleanup map — cancel if client reconnects within grace period
const pendingCleanups = new Map<string, ReturnType<typeof setTimeout>>();
// Track the current active WS per client so stale close events don't start cleanup
const journals = new Map<string, OutputJournal>();
const activeConnections = new Map<string, WebSocket>();
/** Which load of its page a socket belongs to. */
const visits = new WeakMap<WebSocket, string | undefined>();
/** Devices that are in, but wait to hear which page is theirs. */
const arriving = new Map<WebSocket, string>();
const caller = callDevices({
  file: keptFile("calls.json"),
  host: greeting.host ?? "",
  elsewhere: machineOf,
  ownerOf: (session) => terminal.getSessionOwners().get(session),
  isSomebodyHere: () => (inApp ? askApp<boolean>("app.isSomebodyHere").catch(() => false) : Promise.resolve(false)),
  lastSaid: (session) => (inApp && !terminal.sessionExists(session) ? lastSaidInApp(session).catch(() => null) : terminal.lastSaidIn(session)),
});
terminal.onNews(caller);
// The page connects again as soon as it can, and gets what it missed from the journal.
terminal.onSilentClient((clientId) => activeConnections.get(clientId)?.terminate());

const pagesIn = (clients: Iterable<string>, device: string) =>
  new Set([...clients].map(partsOf).filter(([its]) => its === device).map(([, page]) => page));

/** Whether somebody is still at the other end. A page that is just closing may still have something to say first. */
const answers = (ws: WebSocket, within = 1000) =>
  new Promise<boolean>((resolve) => {
    ws.once("pong", () => resolve(true));
    ws.once("close", () => resolve(false));
    setTimeout(() => resolve(false), within);
    ws.ping();
  });
power.on("wake", (within: number) => {
  ssh.checkSSHSessions(within);
  for (const ws of wss.clients) void answers(ws, within).then((here) => here || ws.terminate());
});

const ports = new Ports(HOST);
/** Those that came through another server, which leads to no other port of this one. */
const behind = new WeakSet<WebSocket>();
/** Lets a device see a page that a program shows to its own computer only: this one, or the one that the session is on. */
async function openPort({ sessionId = "", url, tron }: { sessionId?: string; url?: string; tron?: string }, clientId: string, pushEvent: terminal.EventPusher) {
  const place = placeOf(String(url));
  if (!place) throw new Error("That is not a page of this computer.");
  if (inContainer()) throw new Error("Tron runs in a container here, and only its own port can be reached.");
  if (behind.has(activeConnections.get(clientId)!)) throw new Error("Tron is behind another server here, which knows no other address of this computer.");
  const to = { type: "local", remoteHost: place.host, remotePort: place.port };
  const brought = await (forwardInApp(sessionId, clientId, to) ?? (ssh.sshSessionIds.has(sessionId) ? ssh.addForward({ sessionId, ...to }, pushEvent) : null));
  if (brought?.error) throw new Error(brought.error);
  return ports.open(brought ? { ...place, host: "127.0.0.1", port: brought.localPort } : place, partsOf(clientId)[0], tron);
}

const lines = new WeakMap<WebSocket, Socket>();
/** Those that have not answered yet, and how much had come from them by then. Whoever sends something large answers late. */
const silent = new WeakMap<WebSocket, number>();
setInterval(() => {
  for (const ws of wss.clients) {
    const bytesRead = lines.get(ws)?.bytesRead ?? 0;
    if (silent.get(ws) === bytesRead) {
      ws.terminate();
      continue;
    }
    silent.set(ws, bytesRead);
    ws.once("pong", () => silent.delete(ws));
    ws.ping();
  }
}, 30_000).unref();

wss.on("connection", async (ws: WebSocket, req: http.IncomingMessage) => {
  lines.set(ws, req.socket);
  if (["x-forwarded-for", "x-forwarded-host", "forwarded"].some((header) => req.headers[header])) behind.add(ws);
  ws.on("error", () => ws.terminate());
  const words = firstWords(ws);
  await ready;
  const guest = await door.letIn(ws, req, words).catch((error: Error) => {
    console.error("[Tron Web] Somebody could not sign in:", error.message);
    ws.terminate();
  });
  if (!guest) return;
  const { device, visit } = guest;

  // The copy of a tab asks for the page of the first one, which goes on using it.
  const holder = activeConnections.get(`${device}.${guest.page}`);
  arriving.set(ws, device);
  const isCopy = !!holder && visits.get(holder) !== visit && (await answers(holder));
  arriving.delete(ws);
  if (ws.readyState !== WebSocket.OPEN) return;
  const page = guest.page && !isCopy
    ? guest.page
    : pageFor(device, pagesIn(activeConnections.keys(), device), pagesIn(terminal.getSessionOwners().values(), device));
  const clientId = `${device}.${page}`;
  const asked = new URL(req.url || "", "http://localhost").searchParams;

  // Cancel any pending cleanup for this client (reconnected before grace period expired)
  const pendingCleanup = pendingCleanups.get(clientId);
  if (pendingCleanup) {
    clearTimeout(pendingCleanup);
    pendingCleanups.delete(clientId);
    console.log(`[Tron Web] Client ${clientId.slice(0, 8)}… reconnected, cancelled cleanup`);
  }

  // Mark this as the active connection for this client
  activeConnections.get(clientId)?.terminate();
  activeConnections.set(clientId, ws);
  visits.set(ws, visit);
  touch(device, page);
  if (door.gate.needs) void door.devices.seen(device).then(() => tellDevices());
  terminal.forgetClient(clientId);
  const journal=journals.get(clientId)??new OutputJournal();
  journals.set(clientId,journal);
  const replay=journal.resume(asked.get("resume"));
  // CLI agent runs are bound to the socket that started them (events go to its
  // pushEvent, the page holds their state). A new connection means that page
  // reloaded or reconnected — on a refresh the old socket's close can arrive
  // after this, and its stale-close guard would skip the cleanup below.
  cliAgents.stopAll(clientId);
  changes.away(clientId);

  // Immediately tell client which mode and restrictions we're running with. The token stays out of what is compressed.
  ws.send(JSON.stringify({ type: "mode", ...greeting, stream: replay.stream, page, token: guest.token, devices: door.gate.codes, early: guest.isNew ? ASKED_FIRST : undefined }), { compress: false });
  for (const frame of replay.frames) ws.send(frame);

  // Push events to this specific client
  const pushEvent = (channel: string, data: any) => {
    const isOutput=channel==="terminal.incomingData"||channel==="terminal.exit"||channel==="ssh.statusChange";
    const body=isOutput?journal.append(channel,data):JSON.stringify({type:"event",channel,data});
    const target=isOutput?activeConnections.get(clientId):ws;
    if (target?.readyState === WebSocket.OPEN) target.send(body);
  };

  // Update pushEvent for all existing sessions owned by this client
  // (handles WS reconnect without page reload — e.g., mobile sleep/wake)
  terminal.updateClientPushEvent(clientId, pushEvent);
  ssh.updateClientForwardPushers(clientId, pushEvent, terminal.getSessionOwners());

  const answer = async (id: string, channel: string, data?: unknown) => {
    try {
      const result = await handleInvoke(channel, data, clientId, pushEvent);
      ws.send(JSON.stringify({ type: "invoke-response", id, result }));
    } catch (err: any) {
      ws.send(JSON.stringify({ type: "invoke-response", id, error: err.message }));
    }
  };
  if (guest.isNew) for (const channel of ASKED_FIRST) void answer(`early:${channel}`, channel);

  ws.on("message", (raw: Buffer) => {
    if (activeConnections.get(clientId) !== ws) return;
    let msg: any;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    const { type, id, channel, data } = msg;

    if (type === "ping") {
      // Heartbeat response — remote-bridge.ts sends these to detect zombie connections
      ws.send(JSON.stringify({ type: "pong" }));
    } else if (type === "invoke") {
      void answer(id, channel, data);
    } else if (type === "send") {
      handleSend(channel, data, clientId);
    }
  });

  ws.on("close", () => {
    // If this client already has a newer active connection (page refresh race),
    // this is a stale close event — skip cleanup entirely.
    if (activeConnections.get(clientId) !== ws) return;

    activeConnections.delete(clientId);
    touch(device, page);
    if (door.gate.needs) void door.devices.seen(device).then(() => tellDevices());
    terminal.forgetClient(clientId);
    awayFromApp(clientId);
    caller.away(clientId);
    // A page refresh loses the renderer's run state, so its CLI runs can't be
    // picked up again — stop them instead of letting them work unattended.
    cliAgents.stopAll(clientId);
    changes.away(clientId);

    // Health probes have no resumable identity or terminal.
    if (!door.gate.needs && !asked.has("token") && ![...terminal.getSessionOwners().values()].includes(clientId)) {
      letGoAll((client) => client === clientId);
      journals.delete(clientId);
      return;
    }
    // Delay cleanup to allow page reload / reconnection within grace period
    pendingCleanups.set(clientId, setTimeout(() => {
      ssh.cleanupClientSSHSessions(clientId, terminal.getSessionOwners());
      terminal.cleanupClientSessions(clientId);
      letGoAll((client) => client === clientId);
      pendingCleanups.delete(clientId);
      journals.delete(clientId);
      void putAway(device, page);
      console.log(`[Tron Web] Cleaned up sessions for disconnected client ${clientId.slice(0, 8)}…`);
    }, 86_400_000)); // 24 hour grace period — keeps PTY alive for overnight disconnects
  });
});

function tellAll(channel: string, data: unknown) {
  const event = JSON.stringify({ type: "event", channel, data });
  for (const ws of activeConnections.values()) if (ws.readyState === WebSocket.OPEN) ws.send(event);
}

/** The tabs of one browser share its settings. */
function tellOtherTabs(clientId: string, channel: string) {
  for (const [other, ws] of activeConnections) {
    if (other !== clientId && partsOf(other)[0] === partsOf(clientId)[0] && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "event", channel }));
  }
}

/** Tells every screen that shows the devices to look again, and the app who has just come in. */
function tellDevices(joined?: { id: string; name: string }) {
  if (joined) console.log(`[Tron Web] ${joined.name} can use this computer now.`);
  if (!door.gate.codes) return;
  if (inApp) askApp("devices.changed", { joined }).catch(() => {});
  tellAll("devices.changed", { joined });
}

/** Out at once, with everything it had open. */
async function putOut(device: string) {
  if (!(await door.devices.remove(device))) return false;
  door.hangUp(device);
  for (const [ws, its] of arriving) if (its === device) door.refuse(ws, { why: "removed" });
  for (const [clientId, ws] of [...activeConnections]) {
    if (partsOf(clientId)[0] !== device) continue;
    activeConnections.delete(clientId);
    cliAgents.stopAll(clientId);
    door.refuse(ws, { why: "removed" });
  }
  for (const [sessionId, owner] of [...terminal.getSessionOwners()]) {
    if (partsOf(owner)[0] === device) terminal.closeSession(sessionId);
  }
  letGoAll((client) => partsOf(client)[0] === device);
  ports.putOut(device);
  for (const [clientId, timer] of [...pendingCleanups]) {
    if (partsOf(clientId)[0] !== device) continue;
    clearTimeout(timer);
    pendingCleanups.delete(clientId);
  }
  for (const clientId of [...journals.keys()]) if (partsOf(clientId)[0] === device) journals.delete(clientId);
  await Promise.all([forget(device), caller.forget(device)]);
  tellDevices();
  return true;
}

const certificate = findCertificate && front
  ? keepCertificate(findCertificate, (found) => [front, ports].forEach((one) => one.install(found)), ({ state, name, trouble, detail }) => {
      if (state === "on") console.log(`[Tron Web] With HTTPS at https://${name}:${PORT}`);
      if (state === "failed") console.log(`[Tron Web] No certificate for HTTPS (${trouble}). ${detail ?? ""}`);
      tellDevices();
    })
  : null;

/** Where a browser finds this server. With HTTPS it can do more, so that one comes first. */
function addresses() {
  const { state, name } = certificate?.now ?? {};
  return [...(state === "on" && name ? [`https://${name}:${PORT}`] : []), ...addressesOf(HOST, PORT)];
}

/** For the settings, in the app and on every device that is signed in. */
const deviceChannels: Record<string, (data: unknown, asking?: string) => unknown> = {
  "devices.list": async (_, asking) => {
    const sessions = [...terminal.getSessionOwners().values()].map((owner) => partsOf(owner)[0]);
    const list = await door.devices.list();
    return list.map(({ id, name, kind, seen }: Device) => ({
      id,
      name,
      kind,
      seen,
      isHere: pagesIn(activeConnections.keys(), id).size > 0,
      isAsking: id === asking,
      sessions: sessions.filter((device) => device === id).length,
    }));
  },
  "devices.code": () => ({ ...door.code.make(), addresses: addresses() }),
  "devices.remove": (id) => putOut(String(id)),
  "devices.https": () => certificate?.now ?? { state: "off" },
  "devices.httpsAgain": () => certificate?.again(),
};
/** Agents that wait for the end of a limit, in the shells of the app and in those of this server. */
let waitingInApp: Waiting = {};
const waiting = () => ({ ...waitingInApp, ...terminal.limits.agents.waiting() });
/** What was pushed from the sessions of the app, which every device can open, and from those of this server. */
let followedInApp: Followed[] = [];
const followedFor = (clientId: string) => [...followedInApp, ...checks.list().filter(({ sessionId }) => terminal.getSessionOwners().get(sessionId) === clientId)];
function tellFollowed() {
  caller.checked([...followedInApp, ...checks.list()]);
  for (const [clientId, ws] of activeConnections) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "event", channel: "checks.changed", data: followedFor(clientId) }));
  }
}
files.onTrouble((why) => tellAll("storage.trouble", why));
terminal.limits.onWaiting = () => tellAll("terminal.waitingChanged", waiting());
terminal.limits.agents.start();

serveAppSessions({
  tellAll,
  waits: (now) => {
    waitingInApp = now;
    tellAll("terminal.waitingChanged", waiting());
  },
  follows: (now) => {
    followedInApp = now;
    tellFollowed();
  },
  isOwn: (id) => terminal.sessionExists(id) || ssh.sshSessionIds.has(id),
  isHere: (clientId) => activeConnections.has(clientId) || pendingCleanups.has(clientId),
  deviceOf: async (clientId) => {
    const [device] = partsOf(clientId);
    const { name = "", kind = "computer" } = (await door.devices.list()).find(({ id }) => id === device) ?? {};
    return { id: device, name, kind };
  },
  heard: caller.heardApp,
  ended: caller.ended,
  handOver: ssh.handOver,
});
answerApp({
  ...deviceChannels,
  "power.wake": () => wake(5000),
  "power.sleep": () => {
    files.flushAll();
    terminal.getSessionHistory().saveAll();
  },
});

// Channels completely blocked in SSH-only mode (no local PTY or filesystem)
const SSH_ONLY_BLOCKED_CHANNELS = new Set([
  "terminal.create",
  "terminal.conversations",
  "terminal.projects",
  "terminal.pastSaid",
  "ports.open",
  // Fetches arbitrary URLs from the gateway host — would reach its internal network.
  "browser.probe",
  "terminal.scanCommands",
  "log.saveSessionLog",
  "cliAgent.detect",
  "cliAgent.models",
  "cliAgent.start",
  "cliAgent.respond",
  "cliAgent.stop",
  "cliAgent.complete",
  "changes",
  // Forward listeners and -R targets would live on the gateway's own loopback,
  // shared by every user of the gateway.
  "ssh.forward.add",
  "ssh.forward.remove",
  "ssh.forward.list",
]);
if (sshOnly) ssh.disableForwarding();

// Terminal channels that take a sessionId — in SSH-only mode, must be an SSH session
const SSH_ONLY_SESSION_CHANNELS = new Set([
  ...fileTools.CHANNELS,
  "file.saveTempImage",
  "terminal.exec",
  "terminal.getCwd",
  "terminal.getCompletions",
  "terminal.getHistory",
  "terminal.getPicture",
  "terminal.getMissed",
  "terminal.getSystemInfo",
  "terminal.readHistory",
  "terminal.said",
  "terminal.lastSaid",
  "terminal.limit",
  "terminal.goOn",
  "terminal.saidPicture",
  "terminal.agentWords",
  "terminal.clearHistory",
  "terminal.setHistory",
  "terminal.execInTerminal",
  "terminal.sessionExists",
  "terminal.foreground",
  "terminal.atPrompt",
  "terminal.checkCommand",
  "rules.read",
  "project.files",
]);

/** Extract sessionId from invoke data for SSH-only validation. */
function extractSessionId(channel: string, data: any): string | undefined {
  if (!data) return undefined;
  if (typeof data === "string") return data; // many channels pass sessionId as plain string
  if (data.sessionId) return data.sessionId;
  // terminal.checkCommand passes { command, sessionId? }
  if (channel === "terminal.checkCommand" && typeof data === "object") return data.sessionId;
  return undefined;
}

/** What a line of PowerShell prints, in letters of any language. */
const askPowerShell = (command: string, env: Record<string, string> = {}) =>
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${command}`], {
    encoding: "utf8", timeout: 5000, windowsHide: true, env: { ...process.env, ...env },
  });

/** A page opens a terminal, or makes one under an id of its own. Whatever else it wants of that one waits until it is there. */
async function handleInvoke(...asked: Parameters<typeof answerInvoke>): ReturnType<typeof answerInvoke> {
  const [channel, data, clientId] = asked;
  const id = channel === "terminal.create" ? data?.newId : channel === "app.open" ? data?.sessionId : undefined;
  if (typeof id === "string" && id) return opens(id, clientId, answerInvoke(...asked));
  await opened(data, clientId);
  return answerInvoke(...asked);
}

async function answerInvoke(
  channel: string,
  data: any,
  clientId: string,
  pushEvent: terminal.EventPusher
): Promise<any> {
  const [device, page] = partsOf(clientId);
  if (!areSessionIds(channel, data)) throw new Error("That is not a session.");
  if (keepsApart && !mayReach(device, data)) throw new Error("That belongs to another device.");
  const own = <T extends { sessionId: string }>(made: T) => {
    claim(made.sessionId, device);
    // Connecting takes a while. Whoever asked may have been removed since.
    if (!activeConnections.has(clientId) && !pendingCleanups.has(clientId)) terminal.closeSession(made.sessionId);
    return made;
  };

  if (sshOnly) {
    // Block channels that expose the server's local shell / filesystem
    if (SSH_ONLY_BLOCKED_CHANNELS.has(channel) || channel.startsWith("mcp.")) {
      throw new Error(`Not available in SSH-only mode: ${channel}`);
    }

    // For terminal channels with a sessionId, verify it's an SSH session.
    // This prevents users from executing commands on the server's own shell.
    if (SSH_ONLY_SESSION_CHANNELS.has(channel)) {
      const sid = extractSessionId(channel, data);
      if (!sid || !ssh.sshSessionIds.has(sid)) {
        throw new Error("Only SSH sessions are available in SSH-only mode");
      }
    }
  }

  await appListed(data);
  const aboutApp = sshOnly ? undefined : askAboutApp(channel, data, clientId, pushEvent);
  if (aboutApp) return aboutApp;
  if (fileTools.CHANNELS.includes(channel)) return fileTools.answer(channel, data, ssh.sshSessions, sshOnly);
  if (channel.startsWith("mcp.")) return handleMcp(channel, data, () => tellAll("mcp.changed", null));
  switch (channel) {
    case "terminal.create": {
      const inTheApp = data?.reconnectId ? null : await createInApp(data ?? {}, clientId, pushEvent);
      if (inTheApp) return inTheApp;
      const settings = await settingsOf(device).read().catch(() => undefined);
      const { agentsComeBack } = (settings?.aiBehavior ?? {}) as { agentsComeBack?: boolean };
      const { newId, reconnectId, cwd, of, atHome, canWait } = (data ?? {}) as { newId?: string; reconnectId?: string; cwd?: string; of?: string; atHome?: boolean; canWait?: boolean };
      const away = cwd && !terminal.sessionExists(reconnectId ?? newId ?? "") ? await awayFrom(cwd) : null;
      // One that comes back waits for its folder, as in the app, when whoever asks knows about that. A new one starts in the home folder.
      if (away && canWait && (of || reconnectId) && !atHome) return { sessionId: reconnectId ?? newId, away };
      return own(terminal.createSession({ ...data, cwd: away ? undefined : cwd, comesBack: agentsComeBack }, clientId, pushEvent));
    }
    case "terminal.sessionExists":
      return terminal.sessionExists(data);
    case "terminal.atPrompt":
      return terminal.atPrompt(data);
    case "terminal.foreground":
      return terminal.foreground(data);
    case "terminal.checkCommand":
      return terminal.checkCommand(typeof data === "string" ? data : data.command, typeof data === "object" ? data.sessionId : undefined);
    case "terminal.exec":
      return terminal.execCommand(data.sessionId, data.command);
    case "terminal.getCwd":
      return terminal.getCwd(data);
    case "terminal.getCompletions":
      return terminal.getCompletions(data);
    case "terminal.getHistory":
      return terminal.getHistory(data);
    case "terminal.getPicture":
      return terminal.getPicture(data);
    case "terminal.getMissed":
      return terminal.getMissed(data);
    case "terminal.getSystemInfo":
      return terminal.getSystemInfo(data);
    case "ai.testConnection":
      return ai.testConnection(await withItsKey(data));
    case "ai.getModels":
      return ai.getModels(await withItsKey(data));
    case "ai.getModelCapabilities":
      return ai.getModelCapabilities(await withItsKey(data));
    case "connections.discover":
    case "connections.reach":
      if (sshOnly || serverMode === "gateway" || process.env.TRON_DISABLE_DISCOVERY === "1")
        throw new Error("Host discovery is disabled on this server.");
      return channel === "connections.reach" ? connections.reach(data) : connections.discover(data.source, data.refresh);
    case "ssh.inspectHost":
      return connections.inspectHost(data);
    case "ssh.connect": {
      const inTheApp = data?.isNew ? await connectInApp(data, clientId, pushEvent) : null;
      if (inTheApp) return inTheApp;
      const settings = await settingsOf(device).read().catch(() => undefined);
      return own(await ssh.createSSHSession(
        await withSecrets(data),
        clientId,
        pushEvent,
        terminal.getSessions(),
        terminal.getSessionHistory(),
        terminal.getSessionOwners(),
        settings?.keepRemoteShells !== false,
      ));
    }
    case "ssh.testConnection":
      return ssh.testConnection(await withSecrets(data));
    case "ssh.disconnect":
      return ssh.disconnectSession(data);
    case "ssh.profiles.read":
      return ssh.readClientProfiles();
    case "ssh.profiles.write":
      return ssh.writeClientProfiles(data);
    case "ssh.forward.add":
    case "ssh.forward.remove":
    case "ssh.forward.list": {
      // Forwards open loopback listeners on THIS machine — only the client that
      // owns the SSH session may manage them.
      const sid = typeof data === "string" ? data : data?.sessionId;
      if (!sid || terminal.getSessionOwners().get(sid) !== clientId) {
        throw new Error("Not your SSH session");
      }
      if (channel === "ssh.forward.add") return ssh.addForward(data, pushEvent);
      if (channel === "ssh.forward.remove") return ssh.removeForward(data, pushEvent);
      return ssh.listForwards(sid);
    }
    case "savedTabs.read":
      return (await savedTabs.read()) ?? [];
    case "savedTabs.write":
      return savedTabs.write(data);
    case "remote.profiles.read":
      return (await remoteProfiles.read()) ?? [];
    case "remote.profiles.write":
      return remoteProfiles.write(data);
    case "terminal.history.getStats":
      return terminal.getPersistedHistoryStats(keepsApart ? (id) => isOwn(device, id) : undefined);
    case "terminal.history.clearAll":
      return terminal.clearAllPersistedHistory(keepsApart ? (id) => isOwn(device, id) : undefined);
    case "terminal.conversations":
      return terminal.findConversations({ words: String(data?.words ?? ""), ...(Number.isInteger(data?.have) && { have: data.have }) }, clientId);
    case "terminal.projects":
      return terminal.findProjects();
    case "terminal.pastSaid":
      return terminal.pastSaid(data ?? {});
    case "terminal.limit":
      return terminal.limits.agents.limit(data?.sessionId);
    case "terminal.goOn":
      return terminal.limits.agents.want(data?.sessionId, data?.on === true);
    case "terminal.waiting":
      return waiting();
    case "terminal.said":
      return terminal.saidIn(data?.sessionId, data?.have, data?.earlier === true);
    case "terminal.lastSaid":
      return terminal.lastSaidIn(data?.sessionId, data?.isWhole === true);
    case "terminal.saidPicture":
      return terminal.saidPicture(data?.sessionId, String(data?.at));
    case "terminal.agentWords":
      return terminal.agentWords(data?.sessionId, data?.wanted === undefined ? undefined : String(data.wanted));
    case "terminal.readHistory":
      return terminal.readHistory(data?.sessionId || data, data?.lines);
    case "terminal.clearHistory":
      return terminal.clearHistory(typeof data === "string" ? data : data?.sessionId);
    case "terminal.setHistory":
      return terminal.setHistory(data?.sessionId, data?.history);
    case "terminal.execInTerminal":
      return terminal.execInTerminal(data.sessionId, data.command, pushEvent);
    case "terminal.scanCommands":
      return shellWords.commands();
    case "terminal.getShellHistory":
      return shellWords.typedBefore();
    case "web.search":
      return webSearchImpl(data?.query || "");
    case "web.fetch":
      return webFetchImpl(data?.url || "");
    case "cliAgent.detect":
      return cliAgents.detect(data === true);
    case "cliAgent.models":
      return cliAgents.models(data);
    case "cliAgent.start":
      claim(String(data?.runId), device, false);
      return cliAgents.start(data, (ev) => pushEvent("cliAgent.event", ev), clientId);
    case "cliAgent.respond":
      return cliAgents.respond(data);
    case "cliAgent.stop":
      return cliAgents.stop(data);
    case "cliAgent.complete":
      return cliAgents.complete(data);
    case "changes":
      return changes.answer(data, clientId);
    case "checks":
      return data?.act === "list" ? followedFor(clientId) : checks.answer(data ?? {}, clientId);
    case "skills.discover":
      return discoverSkills(data?.cwd);
    case "rules.read": {
      const session = ssh.sshSessions.get(data?.sessionId);
      return session ? project.readRulesOver((command) => session.exec(command, 5000)) : project.readRules({ cwd: data?.cwd });
    }
    case "project.files": {
      const session = ssh.sshSessions.get(data?.sessionId);
      return session ? project.listFilesOver((command) => session.exec(command, 5000)) : project.listFiles(await terminal.getCwd(data?.sessionId));
    }
    case "skills.read":
      return readSkill(data?.path || "");
    case "skills.forAgents":
      return sshOnly ? null : data === undefined ? agentSkill() : setAgentSkill(!!data);
    case "file.saveTempImage":
      return fileTools.keep(data, ssh.sshSessions, sshOnly);
    case "log.saveSessionLog":
      return terminal.saveSessionLog(data);
    case "sessions.read":
      return pageOf(device, page).read();
    case "sessions.write":
      return pageOf(device, page).write(data);
    case "config.read":
      return (await settingsWith(await settingsOf(device).read())) ?? null;
    case "config.write":
    case "config.change": {
      const kept = await changeSettings(settingsOf(device), (seen) => (channel === "config.write" ? data : stores.withFields(seen, data)));
      tellOtherTabs(clientId, "config.changed");
      return kept;
    }
    case "storage.keychain":
      return keychainState();
    case "storage.broken":
      return brokenFiles;
    case "storage.trouble":
      return files.trouble();
    case "devices.self":
      return sshOnly ? { name: "Tron", kind: "tron" } : computer.introduction();
    case "devices.list":
    case "devices.code":
    case "devices.remove":
    case "devices.https":
    case "devices.httpsAgain":
      if (!door.gate.codes) throw new Error("This server does not keep a list of devices.");
      return deviceChannels[channel](data, device);
    case "calls.key":
    case "calls.want":
    case "calls.wanted":
    case "calls.forget":
      // Without signing in nobody knows one device from the other.
      if (!door.gate.needs) throw new Error("Only devices that sign in can be called.");
      return caller.channels[channel](data, device);
    case "config.getSystemPaths": {
      const home = process.env.HOME || os.homedir();
      return {
        home,
        desktop: path.join(home, "Desktop"),
        documents: path.join(home, "Documents"),
        downloads: path.join(home, "Downloads"),
        temp: os.tmpdir(),
      };
    }
    case "clipboard.readText": {
      // Server-side clipboard read — bypasses browser secure context requirement
      try {
        const platform = process.platform;
        if (platform === "darwin") return execSync("pbpaste", { encoding: "utf-8", timeout: 2000 });
        if (platform === "linux") return execSync("xclip -selection clipboard -o", { encoding: "utf-8", timeout: 2000 });
        if (platform === "win32") return askPowerShell("Get-Clipboard -Raw").replace(/\r?\n$/, "");
        return "";
      } catch { return ""; }
    }
    case "clipboard.readImage": {
      // Read image from system clipboard as base64 PNG
      try {
        const platform = process.platform;
        if (platform === "darwin") {
          // osascript: write clipboard image to temp file, read as base64
          const tmp = path.join(os.tmpdir(), `tron-clip-${Date.now()}.png`);
          try {
            execSync(
              `osascript -e 'set img to the clipboard as «class PNGf»' -e 'set fp to open for access POSIX file "${tmp}" with write permission' -e 'write img to fp' -e 'close access fp'`,
              { timeout: 3000 },
            );
            const buf = fs.readFileSync(tmp);
            fs.unlinkSync(tmp);
            return buf.toString("base64");
          } catch {
            try { fs.unlinkSync(tmp); } catch {}
            return null;
          }
        }
        if (platform === "linux") {
          const buf = execSync("xclip -selection clipboard -t image/png -o", { timeout: 2000, encoding: "buffer" });
          return buf.toString("base64");
        }
        if (platform === "win32") {
          const picture = "Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $i = [Windows.Forms.Clipboard]::GetImage(); if ($i) { $m = New-Object IO.MemoryStream; $i.Save($m, [Drawing.Imaging.ImageFormat]::Png); [Convert]::ToBase64String($m.ToArray()) }";
          return askPowerShell(picture).trim() || null;
        }
        return null;
      } catch { return null; }
    }
    case "system.selectFolder":
      return null; // Not available in web mode
    case "ports.open":
      return openPort(data ?? {}, clientId, pushEvent);
    case "browser.probe":
      return probeBrowserUrl(String(data));
    case "shell.openExternal":
      return; // No-op in web mode
    case "shell.openPath":
      return ""; // No-op in web mode
    case "shell.showItemInFolder":
      return; // No-op in web mode
    case "system.flushStorage":
      return; // No-op in web mode
    default:
      throw new Error(`Unknown channel: ${channel}`);
  }
}

function handleSend(channel: string, data: any, clientId: string) {
  if (channel === "page.here") return caller.page(clientId, data);
  const comes = opened(data, clientId);
  if (comes) return void comes.then(() => handleSend(channel, data, clientId));
  if (keepsApart && !mayReach(partsOf(clientId)[0], data)) return;
  // SSH-only mode: only allow send channels for SSH sessions
  if (sshOnly) {
    const sid = data?.id || (typeof data === "string" ? data : undefined);
    if (!sid || !ssh.sshSessionIds.has(sid)) return; // silently drop
  }
  if (tellAboutApp(channel, data, clientId)) return;

  switch (channel) {
    case "terminal.write":
      terminal.writeToSession(data.id, data.data);
      break;
    case "terminal.resize":
      terminal.resizeSession(data.id, data.cols, data.rows);
      break;
    case "terminal.drawn":
      terminal.confirmOutput(clientId, data.id, data.at);
      break;
    case "command.answer":
      terminal.answerCommand(clientId, "asks", data);
      break;
    case "command.done":
      terminal.answerCommand(clientId, "acts", data);
      break;
    case "terminal.close":
      terminal.closeSession(data);
      letGo(data);
      break;
  }
}

// Track whether the listening event has fired — used by both the explicit
// server.on("error") handler below and the uncaughtException safety net
// to decide whether to terminate or stay alive.
let serverStarted = false;
listener.on("listening", () => { serverStarted = true; });

// Explicit error listener — without this, EADDRINUSE surfaces as an
// uncaughtException with the generic "fatal startup error" message and the
// Electron parent can't tell the difference between "port busy" (recoverable
// by force-kill) and "code crashed" (not). Report the precise reason via IPC
// so the parent can react. Post-startup errors are logged but don't exit —
// matches the historical uncaughtException semantics so transient network
// errors don't take down the server.
listener.on("error", (err: any) => {
  const code = err?.code || "EUNKNOWN";
  const msg = `${code}: ${err?.message || String(err)}`;
  if (serverStarted) {
    console.error(`[Tron Web] Server error after start (keeping alive): ${msg}`);
    return;
  }
  console.error(`[Tron Web] Server startup error: ${msg}`);
  if (typeof process.send === "function") {
    try { process.send({ type: "startup_error", code, message: msg, port: PORT }); } catch { /* parent gone */ }
  }
  // Brief delay so the IPC message lands before exit
  setTimeout(() => process.exit(1), 50);
});

// Keys of older versions are plain text until a file has been read once.
void Promise.allSettled([savedTabs.read(), remoteProfiles.read(), ssh.readClientProfiles()]);

listener.listen(PORT, HOST, async () => {
  // Made before anybody knows that the server runs, or it would replace one that `npm run pair` has just made.
  const isNew = !inApp && door.gate.needs === "code" && !(await door.devices.list()).length;
  const firstCode = isNew ? door.code.make().code : null;
  console.log(`[Tron Web] Server running on http://${HOST}:${PORT}`);
  if (isDev) {
    console.log(`[Tron Web] Proxying to Vite at http://localhost:${DEV_VITE_PORT}`);
  }
  if (firstCode) console.log(`[Tron Web] No device can use this server yet.\n${invitation(firstCode, addressesOf(HOST, PORT))}\nFor another code: npm run pair`);
  // Notify parent process (Electron fork) that we're ready
  if (typeof process.send === "function") {
    process.send({ type: "ready", port: PORT });
  }
});

// Cleanup on server shutdown
const shutdownHandler = async () => {
  stopTools();
  cliAgents.stopAll();
  ssh.cleanupAllSSHSessions();
  await terminal.cleanupAllServerSessions();
  checks.close();
  await changes.close();
  process.exit(0);
};
process.on("SIGINT", shutdownHandler);
process.on("SIGTERM", shutdownHandler);
// Started by the desktop app: never outlive it, whichever way it ends.
process.on("disconnect", shutdownHandler);

// Prevent server crashes from unhandled stream/network errors — log and continue.
// Fatal startup errors (e.g. EADDRINUSE) should still crash.
// Whoever started this may be gone. Then each line it prints fails, and the line that says so fails too, without end.
for (const out of [process.stdout, process.stderr]) out.on("error", () => {});
process.on("uncaughtException", (err) => {
  if (!serverStarted) {
    console.error("[Tron Web] Fatal startup error:", err.message);
    process.exit(1);
  }
  console.error("[Tron Web] Uncaught exception (keeping server alive):", err.message);
});
process.on("unhandledRejection", (reason) => {
  console.error("[Tron Web] Unhandled rejection:", reason);
});
