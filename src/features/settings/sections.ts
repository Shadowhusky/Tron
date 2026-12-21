import { keepsDevices } from "../../services/mode";
import { isElectronApp } from "../../utils/platform";

export type SectionId =
  | "models"
  | "agent"
  | "tools"
  | "appearance"
  | "machines"
  | "remote-access"
  | "shortcuts"
  | "updates"
  | "storage";

export interface Section {
  id: SectionId;
  label: string;
  intro: string;
  desktopOnly?: boolean;
}

const ALL: Section[] = [
  { id: "models", label: "Models", intro: "Tron uses this model when you ask in plain words." },
  { id: "agent", label: "Agent", intro: "How Tron reads what you type, and what it does without being asked." },
  { id: "tools", label: "Tools", intro: "What the agent can use besides the terminal, like your issue tracker or a database." },
  { id: "appearance", label: "Appearance", intro: "How Tron looks, and what stays on screen." },
  { id: "machines", label: "Machines", intro: "Every computer you have saved. The colour tells you which one you are on." },
  { id: "remote-access", label: "Remote access", intro: "Use this Tron from a browser on your phone or another computer.", desktopOnly: true },
  { id: "shortcuts", label: "Shortcuts", intro: "Click the keys of an action, then press the ones you want." },
  { id: "updates", label: "Updates", intro: "Tron looks for a new version every few hours, and asks before it downloads one.", desktopOnly: true },
  { id: "storage", label: "Storage", intro: "What Tron keeps on disk so your sessions come back as you left them." },
];

/** A browser that is signed in may let the next device in, as long as the server keeps a list of them. */
export const sections = () => ALL.filter((s) => !s.desktopOnly || isElectronApp() || (s.id === "remote-access" && keepsDevices()));

/** Ids that other parts of the app, and saved links, may still ask for. */
const RENAMED: Record<string, SectionId> = {
  ai: "models",
  "ai-features": "agent",
  view: "agent",
  "web-server": "remote-access",
  ssh: "machines",
  remote: "machines",
};

/** The section somebody asked for, or null for the list of all of them. */
export function resolveSection(id: string | null): SectionId | null {
  const wanted = id && (RENAMED[id] ?? id);
  return sections().find((s) => s.id === wanted)?.id ?? null;
}
