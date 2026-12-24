/** `on`: agents know the `tron` command. `others` are folders with another skill of that name, which Tron leaves alone. */
export interface AgentSkill {
  on: boolean;
  others: string[];
}
export function agentSkill(): Promise<AgentSkill>;
export function setAgentSkill(on: boolean): Promise<AgentSkill>;
export function renewAgentSkill(): Promise<void>;
