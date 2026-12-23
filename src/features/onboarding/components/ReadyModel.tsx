import { useEffect, useEffectEvent, useRef } from "react";
import { Check } from "lucide-react";
import { PROVIDER_NAMES } from "../../../services/ai/providerNames";
import type { AIConfig } from "../../../types";
import { ModelMenu } from "../../settings/components/ModelMenu";
import { kindOf } from "../../settings/providers";
import type { Provider } from "../../settings/useStanding";
import { useProviderTest } from "../../settings/useProviderTest";

/** Long enough to read the time before the page moves on. */
const READ_MS = 800;

interface ReadyModelProps {
  /** With the model that would answer. */
  draft: AIConfig;
  provider: Provider;
  inUse: boolean;
  /** The one to press when in doubt. */
  first: boolean;
  /** Somebody just added its key, which was already the choice. */
  start: boolean;
  /** Another one is being asked. */
  waits: boolean;
  onAsking: (asking: boolean) => void;
  onAnswered: (seconds: number) => void;
  /** Its server did not say which models it has, so somebody has to. */
  onNamed: (model: string) => void;
}

/** A model that can be asked right now. Its button asks it, and only a reply makes it the one in use. */
export function ReadyModel({ draft, provider, inUse, first, start, waits, onAsking, onAnswered, onNamed }: ReadyModelProps) {
  const { result, start: ask, stop } = useProviderTest(draft);
  const name = PROVIDER_NAMES[draft.provider];
  const unnamed = !draft.model;
  const moveOn = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(moveOn.current), []);

  const pick = async () => {
    onAsking(true);
    const seconds = await ask();
    if (seconds === null) return onAsking(false);
    moveOn.current = setTimeout(() => onAnswered(seconds), READ_MS);
  };
  const begin = useEffectEvent(() => {
    if (start && !unnamed) void pick();
  });
  useEffect(() => begin(), []);

  const { state } = result;
  const asking = state === "asking";
  return (
    <li className="provider-head" data-testid={`setup-${draft.provider}`}>
      <span className="provider-name">
        <b>{name}</b>
        <small role="status" data-failed={state === "failed" || undefined}>
          {state === "asking" ? `Waiting for a reply${result.seconds > 2 ? `, ${result.seconds} s` : ""}`
          : state === "replied" ? `Replied in ${result.seconds.toFixed(1)} s`
          : state === "failed" ? result.message
          : kindOf(draft.provider) === "plan" ? provider.text
          : unnamed ? "It does not say which models it has."
          : `Answers with ${draft.model}.`}
        </small>
      </span>
      <span className="provider-end">
        {unnamed ? (
          <ModelMenu
            provider={name}
            value=""
            models={[]}
            favourites={[]}
            empty="Type the name of a model it has."
            testIds={{ trigger: "setup-model", input: "setup-model-name" }}
            onChoose={onNamed}
            onFavourite={() => {}}
          />
        ) : (
          <button
            type="button"
            className="button"
            data-kind={first && (state === "idle" || state === "failed") ? "primary" : undefined}
            data-testid={`setup-use-${draft.provider}`}
            disabled={waits}
            onClick={() => {
              if (asking) stop();
              else if (state !== "replied") void pick();
            }}
          >
            <span data-shown={state === "idle" || undefined}>{inUse ? "Keep" : "Use"} {name}</span>
            <span data-shown={asking || undefined}>Stop</span>
            <span data-shown={state === "failed" || undefined}>Try again</span>
            <span data-shown={state === "replied" || undefined}><Check aria-label="Replied" /></span>
          </button>
        )}
      </span>
    </li>
  );
}
