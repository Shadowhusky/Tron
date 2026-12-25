import type { LayoutNode, LineColour, Tab, TerminalSession } from "../types";
import { agentNameFromTitle } from "./agentStatusDisplay";
import { extractFilename } from "./platform";

export type MachineKind = "local" | "ssh" | "remote" | "pages";

export interface Machine {
  key: string;
  name: string;
  kind: MachineKind;
}

export const LOCAL_MACHINE = "local";
export const PAGES = "pages";

export const LINE_COLOURS: LineColour[] = ["green", "blue", "pink", "orange", "teal", "sky", "slate", "red"];
// Red is left out on purpose: it is kept for machines that look like production.
const AUTOMATIC: LineColour[] = ["blue", "pink", "orange", "teal", "sky", "slate"];
const PRODUCTION = /(^|[^a-z])(prod|production|live)([^a-z]|$)/i;
export const isProduction = (name: string) => PRODUCTION.test(name);

function origin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

type Where = Pick<TerminalSession, "sshProfileId" | "remoteUrl" | "inApp">;

/** Its files and programs are at the other end of an SSH connection, of this page or of the app. */
export const isOverSsh = (session?: Where) => !!(session?.sshProfileId || session?.inApp?.machine);

export function machineKey(session?: Where): string {
  if (session?.sshProfileId) return `ssh:${session.sshProfileId}`;
  if (session?.inApp?.machine) return session.inApp.machine.key;
  if (session?.remoteUrl) return `remote:${origin(session.remoteUrl)}`;
  return LOCAL_MACHINE;
}

/** On the computer that this page comes from. */
export const isHere = (session?: Where) => machineKey(session) === LOCAL_MACHINE;

/** Keeps every saved colour and gives new machines the next one nobody uses. */
export function assignColours(
  machines: Machine[],
  saved: Record<string, LineColour> = {},
): Record<string, LineColour> {
  const colours = { ...saved };
  for (const { key, name, kind } of machines) {
    if (colours[key]) continue;
    if (kind === "pages") colours[key] = "slate";
    else if (kind === "local") colours[key] = "green";
    else if (isProduction(name)) colours[key] = "red";
    else {
      const used = Object.values(colours);
      const count = (c: LineColour) => used.filter((u) => u === c).length;
      colours[key] = AUTOMATIC.reduce((best, c) => (count(c) < count(best) ? c : best));
    }
  }
  return colours;
}

export function leaves(node: LayoutNode): Extract<LayoutNode, { type: "leaf" }>[] {
  return node.type === "leaf" ? [node] : node.children.flatMap(leaves);
}

/** The machine a tab is filed under: its first terminal, or the one its page came from. */
export function tabMachineKey(tab: Pick<Tab, "root">, sessions: Map<string, Parameters<typeof machineKey>[0]>): string {
  const panes = leaves(tab.root);
  const terminal = panes.find((p) => !p.contentType || p.contentType === "terminal");
  if (terminal) return machineKey(sessions.get(terminal.sessionId));
  const file = panes.find((p) => p.machine);
  if (file) return file.machine!;
  const source = panes.find((p) => p.sourceSessionId)?.sourceSessionId;
  if (source && sessions.has(source)) return machineKey(sessions.get(source));
  return panes.some((p) => p.contentType === "browser") ? PAGES : LOCAL_MACHINE;
}

export interface TabGroup {
  key: string;
  tabs: Tab[];
}

/** Tabs by machine, as the sidebar lists them: this computer, the others as they were opened, then pages. */
export function groupTabs(tabs: Tab[], sessions: Map<string, TerminalSession>): TabGroup[] {
  const groups = new Map<string, Tab[]>();
  for (const tab of tabs) {
    const type = tab.root.type === "leaf" ? tab.root.contentType : undefined;
    if (type === "settings" || type === "ssh-connect") continue;
    const key = tabMachineKey(tab, sessions);
    groups.set(key, [...(groups.get(key) ?? []), tab]);
  }
  const rank = (key: string) => (key === LOCAL_MACHINE ? 0 : key === PAGES ? 2 : 1);
  return [...groups].map(([key, list]) => ({ key, tabs: list })).sort((a, b) => rank(a.key) - rank(b.key));
}

const PLACEHOLDER = /^(Terminal|New Tab|Local|Remote)( \(Copy\))?$/;

/** Looking around says less about a session than the folder it is in. */
const GLANCE = /^(?:cd|ls|ll|la|l|pwd|clear|cat|echo|which|whoami|history|exit|z|git (?:status|st|log|diff|show|branch|checkout|switch|pull|fetch|add|commit|push))(?:\s|$)/;
const LONGEST = 32;

/** `PORT=3000 npm start` */
const VARIABLES = /^(?:\w+=(?:"[^"]*"|'[^']*'|[^\s"'])*\s+)+(?=\S)/;

/** A name for a session after what was started in it, when that says something. */
export function nameFromCommand(command: string): string | null {
  const text = command.trim().replace(VARIABLES, "");
  if (!text || GLANCE.test(text)) return null;
  return text.length > LONGEST ? `${text.slice(0, LONGEST).trimEnd()}…` : text;
}

/** What people call a session: the name they gave it, what its agent is doing, or its folder. */
export function sessionName(
  session: TerminalSession | undefined,
  tabTitle: string,
  opts: { locked?: boolean; agentTitle?: string | null; machineName?: string } = {},
): string {
  if (opts.locked) return tabTitle;
  const agent = opts.agentTitle ? agentNameFromTitle(opts.agentTitle) : null;
  if (agent) return agent;
  const generic =
    PLACEHOLDER.test(tabTitle) ||
    [opts.machineName, session?.remoteUrl && host(session.remoteUrl)].includes(tabTitle) ||
    (!!opts.machineName && tabTitle.endsWith(`@${opts.machineName}`));
  if (!generic) return tabTitle;
  const cwd = session?.cwd?.replace(/[/\\]+$/, "");
  if (!cwd) return "shell";
  const home = /^(\/Users|\/home|[a-z]:\\Users)[/\\][^/\\]+$/i.test(cwd) || cwd === "/root";
  return home ? "home" : extractFilename(cwd) || cwd;
}

function host(url = ""): string {
  try {
    return new URL(url).host.replace(/^www\./, "") || url;
  } catch {
    return url;
  }
}

/** A name for every pane, numbered where two on one machine would read the same. `inApp`: what the app calls one of its own. */
export function nameSessions(
  groups: { name: string; tabs: Tab[] }[],
  sessions: Map<string, TerminalSession>,
  agentTitle: (sessionId: string) => string | null,
  inApp: (sessionId: string) => string | undefined = () => undefined,
): Map<string, string> {
  const names = new Map<string, string>();
  for (const group of groups) {
    const seen = new Map<string, number>();
    for (const tab of group.tabs) {
      leaves(tab.root).forEach((pane, i) => {
        const id = pane.sessionId;
        const session = sessions.get(id);
        // Another terminal in the same place can have a name of its own too.
        const isNamed = i > 0 && !!session?.titleLocked && session.title !== tab.title;
        const locked = isNamed || (i === 0 && tab.titleLocked);
        let name: string;
        if (pane.contentType === "editor" && pane.editorPath) name = extractFilename(pane.editorPath);
        else if (pane.contentType === "browser") name = locked ? tab.title : host(pane.url) || "Web page";
        else {
          name = (!locked && inApp(id)) || sessionName(session, isNamed ? session!.title : i === 0 ? tab.title : "Terminal", {
            locked,
            agentTitle: agentTitle(id),
            machineName: group.name,
          });
        }
        const count = (seen.get(name) ?? 0) + 1;
        seen.set(name, count);
        names.set(id, count > 1 ? `${name} ${count}` : name);
      });
    }
  }
  return names;
}
