import { useState } from "react";
import { CLI_AGENT_PROVIDERS, type CliAgentProvider } from "../../../services/ai/cliAgent/providers";
import { hereName } from "../providers";

interface PlanHelpProps {
  id: CliAgentProvider;
  installed: boolean;
  askAgain: () => Promise<unknown>;
}

/** How to get an installed program ready, with a button that looks again. */
export function PlanHelp({ id, installed, askAgain }: PlanHelpProps) {
  const [looking, setLooking] = useState(false);
  const { site, signIn } = CLI_AGENT_PROVIDERS[id];
  const look = async () => {
    setLooking(true);
    await askAgain().catch(() => {});
    setLooking(false);
  };
  return (
    <div className="provider-part provider-help" data-testid="cli-provider-settings">
      <p>
        {installed ? (
          "Sign in once: run "
        ) : (
          <>
            Install it from{" "}
            <a href={`https://${site}`} target="_blank" rel="noreferrer">
              {site}
            </a>
            , then run{" "}
          </>
        )}
        <code>{signIn}</code> in a terminal on {hereName()}.
      </p>
      <button type="button" className="button" disabled={looking} onClick={() => void look()}>
        <span data-shown={!looking || undefined}>Check again</span>
        <span data-shown={looking || undefined}>
          <i className="spinner" aria-label="Looking" />
        </span>
      </button>
    </div>
  );
}
