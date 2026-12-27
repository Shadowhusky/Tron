import { SliderRow } from "../../../components/ui/SliderRow";
import { SwitchRow } from "../../../components/ui/Switch";
import { useConfig } from "../../../contexts/ConfigContext";
import { isElectronApp } from "../../../utils/platform";
import { CallsRow } from "../../calls/CallsRow";
import { useCalls } from "../../calls/useCalls";
import { useModelConfig } from "../useModelConfig";
import { AgentSkillRow } from "./AgentSkillRow";
import { useNotifications } from "../useNotifications";

const MOST_STEPS = 300;

export function Agent() {
  const { config, aiBehavior, updateAIBehavior, updateConfig } = useConfig();
  const { ai, limit } = useModelConfig();
  const notifications = useNotifications();
  const { state } = useCalls();
  return (
    <>
      <SwitchRow
        label="Tell commands and requests apart"
        note="You type both in the same box. Turned off, everything you type runs as a command."
        on={aiBehavior.autoDetect}
        testId="toggle-autoDetect"
        onChange={(autoDetect) => updateAIBehavior({ autoDetect })}
      />
      <SwitchRow
        label="Offer to suggest a command"
        note="You say what you want, Tron writes the command, and you decide whether it runs."
        on={aiBehavior.adviceMode}
        testId="toggle-adviceMode"
        onChange={(adviceMode) => updateAIBehavior({ adviceMode })}
      />
      <SwitchRow
        label="Suggest what to ask next"
        note="While the box is empty, Tron sends your model what the terminal printed last."
        on={aiBehavior.ghostText}
        testId="toggle-ghostText"
        onChange={(ghostText) => updateAIBehavior({ ghostText })}
      />
      <SwitchRow
        label="Bring agents back after a restart"
        note="Claude Code and Codex go on with their conversation when you open their session again. Turned off, the box offers it."
        on={aiBehavior.agentsComeBack}
        testId="toggle-agentsComeBack"
        onChange={(agentsComeBack) => updateAIBehavior({ agentsComeBack })}
      />
      {isElectronApp() && (
        <SwitchRow
          label="Stay awake while an agent works"
          note="The screen can go dark, but the computer does not sleep before the agent is done. Closing a laptop still puts it to sleep."
          on={aiBehavior.staysAwake}
          testId="toggle-staysAwake"
          onChange={(staysAwake) => updateAIBehavior({ staysAwake })}
        />
      )}
      <SwitchRow
        label="Follow the checks on GitHub"
        note="After a push Tron asks GitHub, with your own gh, how the checks go, and says when they are through. When one has failed, Fix gives your agent the logs."
        on={config.followChecks !== false}
        testId="toggle-followChecks"
        onChange={(followChecks) => updateConfig({ followChecks })}
      />
      <AgentSkillRow />
      <SwitchRow
        label="Name sessions after their task"
        note="Names you give yourself always stay."
        on={aiBehavior.aiTabTitles}
        testId="toggle-aiTabTitles"
        onChange={(aiTabTitles) => updateAIBehavior({ aiTabTitles })}
      />
      {state && state !== "never" ? (
        <CallsRow />
      ) : (
        <SwitchRow
          label="Notify me when something finishes"
          note={
            notifications.missing ? "This browser cannot show notifications from Tron."
            : notifications.blocked ? "This browser blocks them. Allow notifications for this page in its settings, then reload."
            : "Or when it needs a yes from you. Only while you are in another window."
          }
          on={notifications.on}
          disabled={notifications.missing || notifications.blocked}
          testId="toggle-desktopNotifications"
          onChange={(on) => void notifications.turn(on)}
        />
      )}
      <SliderRow
        label="Steps for one request"
        note="A request that gets this far ends there. Claude Code and Codex set their own limit."
        min={10}
        max={MOST_STEPS}
        step={10}
        value={ai.maxAgentSteps ?? MOST_STEPS}
        format={(n) => `${n} steps`}
        testId="max-steps-slider"
        resetLabel={`Back to ${MOST_STEPS}`}
        onReset={ai.maxAgentSteps && ai.maxAgentSteps !== MOST_STEPS ? () => limit({ maxAgentSteps: undefined }) : undefined}
        onCommit={(maxAgentSteps) => limit({ maxAgentSteps })}
      />
    </>
  );
}
