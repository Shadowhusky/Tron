import { seesByName } from "../../services/ai";
import { isCliAgentProvider } from "../../services/ai/cliAgent/providers";
import { isStarred } from "../../services/ai/favourites";
import type { AIModel } from "../../types";

/** Servers on somebody's own computer say it themselves. For all others the name does. */
const sees = ({ name, provider, capabilities }: AIModel) =>
  (provider === "lmstudio" || provider === "ollama") && capabilities ? capabilities.includes("vision") : seesByName(provider, name) === true;

/** Another model that takes pictures: rather one of the same provider, then one that is chosen or starred. */
export function whoSees(models: AIModel[], provider: string, saved: Record<string, { model?: string }> = {}, starred: string[] = []): AIModel | undefined {
  const rank = (model: AIModel) =>
    (model.provider === provider ? 4 : 0) + (saved[model.provider]?.model === model.name ? 2 : 0) + (isStarred(starred, model) ? 1 : 0);
  return models
    .filter((model) => !isCliAgentProvider(model.provider) && sees(model))
    .reduce<AIModel | undefined>((best, model) => (best && rank(best) >= rank(model) ? best : model), undefined);
}
