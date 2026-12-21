import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isCliAgentProvider, CLI_AGENT_PROVIDERS } from "../../services/ai/cliAgent/providers";
import { checkProvider, findCliAgents, type CliAgents, type Connection, type ProviderCheck } from "../../services/ai/providerCheck";
import type { AIConfig } from "../../types";
import { kindOf, planStanding, standing, type Standing } from "./providers";

const AGENTS_KEY = ["cli-agents"];
const everyoneIn = (found?: CliAgents) => !!found?.claude?.loggedIn && !!found.codex?.loggedIn;

export const checkKey = ({ provider, baseUrl, apiKey }: Connection) => ["provider-check", provider, baseUrl ?? "", apiKey ?? ""];

export interface Provider extends Standing {
  /** What it said it has. Empty when it was not asked or did not say. */
  models: string[];
  check: ProviderCheck | undefined;
  /** Waiting for the first answer. */
  asking: boolean;
  /** Looks again now, instead of at the next visit. */
  askAgain: () => Promise<unknown>;
}

/** Asks a provider how it is doing, but only while somebody is looking. */
export function useStanding(draft: AIConfig, looking: boolean): Provider {
  const client = useQueryClient();
  const { provider, baseUrl, apiKey } = draft;
  const kind = kindOf(provider);
  const plan = isCliAgentProvider(provider);

  const agents = useQuery({
    queryKey: AGENTS_KEY,
    queryFn: () => findCliAgents(),
    enabled: looking && plan,
    // Signing in happens elsewhere, so look again on every return until both are in.
    staleTime: ({ state }) => (everyoneIn(state.data) ? 10 * 60_000 : 0),
    refetchOnWindowFocus: true,
    retry: 0,
  });
  const check = useQuery({
    queryKey: checkKey(draft),
    queryFn: ({ signal }) => checkProvider({ provider, baseUrl, apiKey }, signal),
    enabled: looking && !plan && (kind === "cloud" ? !!apiKey : !!baseUrl),
    staleTime: kind === "local" ? 4000 : 5 * 60_000,
    refetchInterval: kind === "local" ? 8000 : false,
    retry: 0,
  });

  if (isCliAgentProvider(provider)) {
    const { kind: cli, models } = CLI_AGENT_PROVIDERS[provider];
    return {
      ...planStanding(provider, agents.data?.[cli], agents.isError),
      models,
      check: undefined,
      asking: agents.isPending && agents.isFetching,
      askAgain: () => client.fetchQuery({ queryKey: AGENTS_KEY, queryFn: () => findCliAgents(true), staleTime: 0 }),
    };
  }
  return {
    ...standing(draft, check.data),
    models: check.data?.state === "ready" ? check.data.models : [],
    check: check.data,
    asking: check.isPending && check.isFetching,
    askAgain: check.refetch,
  };
}
