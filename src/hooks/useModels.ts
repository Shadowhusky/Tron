import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { AIConfig, AIModel } from "../types";
import { aiService, type Abilities } from "../services/ai";
import { useConfig } from "../contexts/ConfigContext";

/** Asks again once a model has shown that it thinks, or that it takes no pictures. */
export function useModelLessons() {
  const queries = useQueryClient();
  useEffect(() => {
    const again = () => {
      void queries.invalidateQueries({ queryKey: ["allConfiguredModels"] });
      void queries.invalidateQueries({ queryKey: ["abilities"] });
    };
    window.addEventListener("tron:modelLearned", again);
    return () => window.removeEventListener("tron:modelLearned", again);
  }, [queries]);
}

/** What the model of a session can do. Undefined until somebody has said so. */
export function useAbilities(session: AIConfig | undefined): Abilities | undefined {
  const { provider, model, baseUrl } = aiService.configOf(session);
  return useQuery({
    queryKey: ["abilities", provider, model, baseUrl],
    queryFn: () => aiService.abilitiesOf(session),
    enabled: !!model,
    // A server that could not say may be on by now.
    staleTime: ({ state }) => (state.data?.sees === undefined ? 5_000 : 5 * 60_000),
    retry: 0,
  }).data;
}

/**
 * Fetch models from ALL configured providers (for ContextBar model popover).
 * Reads provider configs from ConfigContext (persisted in config.json).
 * Only refetches on explicit invalidateModels() (e.g. Settings Save).
 */
export function useAllConfiguredModels() {
  const { config } = useConfig();
  // Include providerConfigs in the key so React Query refetches when configs change
  // (invalidateModels() can fire before React propagates new config to the closure)
  const configKey = JSON.stringify(config.providerConfigs ?? {});
  return useQuery<AIModel[]>({
    queryKey: ["allConfiguredModels", configKey],
    queryFn: () => aiService.getAllConfiguredModels(config.providerConfigs),
    staleTime: 10 * 60_000, // 10 min — cloud providers are now fetched live
    refetchOnWindowFocus: false,
    placeholderData: (prev) => prev, // keep previous models visible while refetching
    retry: 0,
  });
}

/** Asks every provider again, after a change in the settings. */
export function useInvalidateModels() {
  const queries = useQueryClient();
  return () => {
    void queries.invalidateQueries({ queryKey: ["allConfiguredModels"] });
    void queries.invalidateQueries({ queryKey: ["abilities"] });
  };
}
