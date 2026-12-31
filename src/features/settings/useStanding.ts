import { queryOptions, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { isCliAgentProvider, CLI_AGENT_PROVIDERS } from "../../services/ai/cliAgent/providers";
import { checkProvider, findCliAgents, type CliAgents, type Connection, type ProviderCheck } from "../../services/ai/providerCheck";
import type { AIConfig } from "../../types";
import { kindOf, planStanding, standing, type ProviderKind, type Standing } from "./providers";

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

const agentsQuery = (looking: boolean) =>
  queryOptions({
    queryKey: AGENTS_KEY,
    queryFn: () => findCliAgents(),
    enabled: looking,
    // Signing in happens elsewhere, so look again on every return until both are in.
    staleTime: ({ state }) => (everyoneIn(state.data) ? 10 * 60_000 : 0),
    refetchOnWindowFocus: true,
    retry: 0,
  });

/** A program on this computer comes and goes. Anything else is asked again only while it does not answer. */
const mayChange = (kind: ProviderKind, check?: ProviderCheck) => kind === "local" || check?.state === "unreachable";

/** Claude Code and Codex are only asked for their models once they are signed in. */
const connectionQuery = ({ provider, baseUrl, apiKey }: Connection, looking: boolean, signedIn: boolean) => {
  const kind = kindOf(provider);
  return queryOptions({
    queryKey: checkKey({ provider, baseUrl, apiKey }),
    queryFn: ({ signal }) => checkProvider({ provider, baseUrl, apiKey }, signal),
    enabled: looking && (kind === "plan" ? signedIn : kind === "cloud" ? !!apiKey : !!baseUrl),
    staleTime: ({ state }) => (mayChange(kind, state.data) ? 4000 : 5 * 60_000),
    refetchInterval: ({ state }) => mayChange(kind, state.data) && 8000,
    retry: 0,
  });
};

/** Asks providers how they are doing, but only while somebody is looking. */
export function useStandings(drafts: AIConfig[], looking: boolean): Provider[] {
  const client = useQueryClient();
  const agents = useQuery(agentsQuery(looking && drafts.some((d) => isCliAgentProvider(d.provider))));
  const signedIn = ({ provider }: AIConfig) => isCliAgentProvider(provider) && !!agents.data?.[CLI_AGENT_PROVIDERS[provider].kind]?.loggedIn;
  const checks = useQueries({ queries: drafts.map((d) => connectionQuery(d, looking, signedIn(d))) });

  return drafts.map((draft, i) => {
    const { provider } = draft;
    const check = checks[i];
    const listed = check.data?.state === "ready" ? check.data.models : [];
    if (isCliAgentProvider(provider)) {
      const { kind, models } = CLI_AGENT_PROVIDERS[provider];
      return {
        ...planStanding(provider, agents.data?.[kind], agents.isError),
        models: listed.length ? listed : models,
        check: undefined,
        asking: agents.isPending && agents.isFetching,
        askAgain: () => client.fetchQuery({ queryKey: AGENTS_KEY, queryFn: () => findCliAgents(true), staleTime: 0 }),
      };
    }
    return {
      ...standing(draft, check.data),
      models: listed,
      check: check.data,
      asking: check.isPending && check.isFetching,
      askAgain: check.refetch,
    };
  });
}

export const useStanding = (draft: AIConfig, looking: boolean) => useStandings([draft], looking)[0];
