import { SliderRow } from "../../../components/ui/SliderRow";
import { contextCharsFor, inferContextTokens, tokensToChars } from "../../../utils/modelContext";
import type { ModelConfig } from "../useModelConfig";

/** In thousands of tokens. */
const STEPS = [4, 8, 16, 32, 64, 128, 200, 400, 1000];
const amount = (k: number) => (k >= 1000 ? `${k / 1000}M tokens` : `${Math.round(k)}k tokens`);

/** How much is sent along with a request. Tron counts it in characters, people know it in tokens. */
export function ModelRoom({ models }: { models: ModelConfig }) {
  const { model, contextWindow } = models.ai;
  const now = contextCharsFor(model, contextWindow) / tokensToChars(1000);
  const at = STEPS.reduce((best, k, i) => (Math.abs(k - now) < Math.abs(STEPS[best] - now) ? i : best), 0);
  const known = inferContextTokens(model);
  return (
    <SliderRow
      label="Context window"
      note={
        contextWindow ? "How much of the conversation and the terminal goes along with a request. You chose this size."
        : known ? "How much of the conversation and the terminal goes along with a request. This is what your model takes."
        : "How much of the conversation and the terminal goes along with a request. Tron does not know this model, so it starts small."
      }
      min={0}
      max={STEPS.length - 1}
      value={at}
      format={(i) => amount(i === at ? now : STEPS[i])}
      testId="context-window-slider"
      resetLabel="Use what the model takes"
      onReset={contextWindow ? () => models.limit({ contextWindow: undefined }) : undefined}
      onCommit={(i) => models.limit({ contextWindow: tokensToChars(STEPS[i] * 1000) })}
    />
  );
}
