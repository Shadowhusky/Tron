import { useEffect, useState } from "react";
import type { AgentSkill } from "../../../../shared/agentSkill.cjs";
import { SwitchRow } from "../../../components/ui/Switch";
import { IPC } from "../../../constants/ipc";

const ask = (on?: boolean) => window.electron?.ipcRenderer?.invoke(IPC.SKILL_FOR_AGENTS, on) as Promise<AgentSkill | null>;

/** Whether agents on this computer know the `tron` command. The files that tell them so are the setting. */
export function AgentSkillRow() {
  const [skill, setSkill] = useState<AgentSkill | null>(null);
  useEffect(() => void ask()?.then(setSkill, () => {}), []);
  if (!skill) return null;
  const { on, others } = skill;
  return (
    <SwitchRow
      label="Let agents open terminals"
      note={
        others.length
          ? `There is another skill called tron in ${others.join(" and ")}. Tron leaves it alone.`
          : "Claude Code and Codex start a server or another agent beside their terminal, and read it. You are asked first. Adds a skill to their folders."
      }
      on={on}
      testId="toggle-agentSkill"
      onChange={(on) => {
        setSkill({ on, others });
        ask(on)?.then(setSkill, () => setSkill(skill));
      }}
    />
  );
}
