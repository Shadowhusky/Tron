import { IPC } from "../constants/ipc";

export interface ToolLine {
  name: string;
  line: string;
}

export type ToolSource = "claude" | "codex" | "cursor" | "own" | "project";

/** A server with tools (MCP), as Settings › Tools shows it. Keys in what it runs are dots. */
export interface ToolServer {
  id: string;
  name: string;
  from: ToolSource;
  /** The folder of the project whose file named it. */
  project?: string;
  runs: string;
  program: boolean;
  on: boolean;
  state: "off" | "idle" | "starting" | "ready" | "signin" | "waiting" | "failed";
  problem?: string;
  /** The last words of a program that failed. */
  lines?: string;
  tools?: ToolLine[];
  /** A project's server asks before it starts: this is exactly what would run. */
  asks?: { exact: string; print: string; again?: boolean };
  signedIn?: boolean;
}

/** What the agent is told about the servers that are on. */
export interface OfferedServer {
  id: string;
  name: string;
  note?: string;
  tools: ToolLine[];
}

export interface ToolAnswer {
  text: string;
  cut?: boolean;
  failed?: boolean;
}

type Failed = { error?: string };

function invoke<T>(channel: string, data?: unknown): Promise<T & Failed> {
  const ipc = window.electron?.ipcRenderer;
  if (!ipc?.invoke) return Promise.reject(new Error("Tools are not available here."));
  return ipc.invoke(channel, data) as Promise<T & Failed>;
}

export const listTools = (cwd?: string) => invoke<{ servers: ToolServer[]; unread: string[] }>(IPC.MCP_LIST, { cwd });

/** Switching on a project's server needs `agreed`, the print of what it was shown to run. */
export const switchTool = (id: string, on: boolean, cwd?: string, agreed?: string) =>
  invoke<{ asks?: ToolServer["asks"]; address?: string }>(IPC.MCP_SWITCH, { id, on, cwd, agreed });

export const addTool = (name: string, entry: unknown) => invoke<{ id: string; address?: string }>(IPC.MCP_ADD, { name, entry });
export const removeTool = (id: string) => invoke<object>(IPC.MCP_REMOVE, { id });
export const retryTool = (id: string, cwd?: string) => invoke<{ address?: string }>(IPC.MCP_RETRY, { id, cwd });
export const signInTool = (id: string, cwd?: string) => invoke<{ address?: string }>(IPC.MCP_SIGN_IN, { id, cwd });
export const signOutTool = (id: string, cwd?: string) => invoke<object>(IPC.MCP_SIGN_OUT, { id, cwd });

export async function offeredTools(cwd?: string): Promise<OfferedServer[]> {
  const found = await invoke<OfferedServer[]>(IPC.MCP_TOOLS, { cwd });
  return Array.isArray(found) ? found : [];
}

export const describeTool = (id: string, tool: string, cwd?: string) =>
  invoke<{ text: string; schema?: Record<string, unknown> }>(IPC.MCP_DESCRIBE, { id, tool, cwd });

/** Asks again while the tool still works. Stopping the agent stops the call. */
export async function callTool(id: string, tool: string, args: Record<string, unknown>, cwd: string | undefined, signal?: AbortSignal): Promise<ToolAnswer> {
  const callId = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const cancel = () => void invoke(IPC.MCP_CANCEL, { callId }).catch(() => {});
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    let answer = await invoke<ToolAnswer & { running?: boolean }>(IPC.MCP_CALL, { callId, id, tool, args, cwd });
    while (answer.running && !signal?.aborted) answer = await invoke(IPC.MCP_RESULT, { callId });
    signal?.throwIfAborted();
    return answer.error ? { text: answer.error, failed: true } : answer;
  } finally {
    signal?.removeEventListener("abort", cancel);
  }
}

export function onToolsChanged(listener: () => void): () => void {
  const off = window.electron?.ipcRenderer?.on?.(IPC.MCP_CHANGED, listener);
  return typeof off === "function" ? off : () => {};
}

/** What the agent wants to do with a tool, for the question before it. */
export interface ToolUse {
  id: string;
  server: string;
  tool: string;
  args: Record<string, unknown>;
}
