import { useMemo } from "react";
import { ChevronDown } from "lucide-react";
import { Menu, MenuItem } from "../../../components/ui/Menu";
import { useStatuses } from "../../../contexts/MachineContext";
import type { AgentStep } from "../../../types";
import { TheirContext } from "../../box/TheirContext";
import { isOver, SENDING } from "../theirThread";
import type { Now } from "../threadModel";
import type { Theirs } from "../useTheirThread";
import { AgentThread, type AgentThreadProps } from "./AgentThread";

/** What the agent in the terminal does now. Its words say that a turn is over, its terminal that one still goes on. */
function useNow({ agent, steps, isFresh, isSending }: Theirs, sessionId: string): { steps: AgentStep[] } & Pick<Now, "running" | "pending"> {
  const { active = false, permission = false, asks = "" } = useStatuses().get(sessionId) ?? {};
  const running = (active || isFresh || isSending) && !isOver(steps);
  const isAsked = running && permission;
  const uses = useMemo(() => steps.slice(steps.map(({ step }) => step).lastIndexOf("separator") + 1).some(({ step }) => step === "executing"), [steps]);
  const question = asks.split("\n")[0] || `${agent} asks something`;
  const shown = useMemo(() => {
    if (isAsked && !uses) return [...steps, { step: "asks", output: question }];
    // It does something that its words say nothing of, like shortening them.
    return active && steps.at(-1)?.payload?.isLate ? [...steps.slice(0, -1), SENDING] : steps;
  }, [isAsked, uses, steps, question, active]);
  return { steps: shown, running, pending: isAsked && uses ? asks || question : null };
}

function Who({ agent, isOwn, onChoose }: { agent: string; isOwn: boolean; onChoose: (isOwn: boolean) => void }) {
  return (
    <Menu
      label="Whose conversation"
      align="end"
      trigger={
        <button type="button" className="thread-who" data-testid="thread-who" title="Whose conversation">
          {isOwn ? "Tron" : agent}
          <ChevronDown aria-hidden />
        </button>
      }
    >
      <MenuItem checked={!isOwn} onSelect={() => onChoose(false)}>{agent}</MenuItem>
      <MenuItem checked={isOwn} onSelect={() => onChoose(true)}>Tron</MenuItem>
    </Menu>
  );
}

interface WhoseThreadProps extends Omit<AgentThreadProps, "theirs" | "who"> {
  theirs: Theirs | null | undefined;
  isOwn: boolean;
  onChoose: (isOwn: boolean) => void;
  /** Says something to the agent in the terminal. */
  onTell: (text: string) => void;
}

function TheirThread({ theirs, ...rest }: Omit<AgentThreadProps, "theirs"> & { theirs: Theirs }) {
  return <AgentThread {...rest} theirs={{ ...theirs, ...useNow(theirs, rest.sessionId) }} />;
}

/** What is said in a session: with the agent that runs in its terminal, or with Tron's own. */
export function WhoseThread({ theirs, isOwn, onChoose, onTell, ...rest }: WhoseThreadProps) {
  if (isOwn || !theirs) {
    if (!isOwn) return <p className="thread-late">Reading the conversation…</p>;
    return <AgentThread {...rest} who={theirs && <Who agent={theirs.agent} isOwn onChoose={onChoose} />} />;
  }
  const { agent, holds, steps } = theirs;
  const who = (
    <>
      {/* Where the conversation is the whole screen, the box says it. */}
      {rest.onClose && !!holds?.used && <TheirContext agent={agent} holds={holds} isNamed isFree={isOver(steps)} onShorten={() => onTell("/compact")} />}
      <Who agent={agent} isOwn={false} onChoose={onChoose} />
    </>
  );
  return <TheirThread {...rest} theirs={theirs} onAsk={onTell} who={who} />;
}
