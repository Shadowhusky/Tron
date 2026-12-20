import { useEffect, useState, useRef, useCallback } from "react";
import type { AIConfig, AIProvider } from "../../../types";
import { aiService } from "../../../services/ai";
import {
  CLI_AGENT_PROVIDERS,
  isCliAgentProvider,
} from "../../../services/ai/cliAgent/providers";
import { detectCliAgents } from "../../../services/ai/cliAgent/runner";
import { useConfig } from "../../../contexts/ConfigContext";
import {
  normalizeProvider,
  providerDraft,
  providerError,
  providerIssue,
  localAddresses,
} from "../../../services/ai/providerSetup";

type Status = {
  kind: "ready" | "testing" | "error" | "verified" | "saved";
  message: string;
};
const idle: Status = { kind: "ready", message: "" };
export function useProviderSetup() {
  const { config } = useConfig();
  const [draft, setDraft] = useState<AIConfig>(() =>
    providerDraft(aiService.getConfig(), aiService.getConfig().provider, {
      [aiService.getConfig().provider]: aiService.getConfig(),
    }),
  );
  const edits = useRef(new Map<AIProvider, AIConfig>());
  const [status, setStatus] = useState<Status>(idle);
  const [models, setModels] = useState<string[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanHint, setScanHint] = useState("");
  const version = useRef(0);
  const active = useRef<AbortController | null>(null);
  const scanningRef = useRef(0);
  const current = normalizeProvider(aiService.getConfig());
  const candidate = normalizeProvider(draft);
  const dirty = (Object.keys(candidate) as (keyof AIConfig)[]).some(
    (k) => JSON.stringify(candidate[k]) !== JSON.stringify(current[k]),
  );
  const clear = () => {
    version.current++;
    active.current?.abort();
    setStatus(idle);
  };
  const invalidateModels = () => {
    scanningRef.current++;
    setScanning(false);
    setModels([]);
    setScanHint("");
  };
  const change = (patch: Partial<AIConfig>) => {
    if ("apiKey" in patch || "baseUrl" in patch) invalidateModels();
    clear();
    setDraft((prev) => {
      if ("baseUrl" in patch && prev.apiKey && patch.baseUrl !== prev.baseUrl) {
        return { ...prev, ...patch, apiKey: undefined };
      }
      return { ...prev, ...patch };
    });
  };
  const select = (id: AIProvider) => {
    edits.current.set(draft.provider, draft);
    clear();
    invalidateModels();
    const next =
      edits.current.get(id) ?? providerDraft(draft, id, config.providerConfigs);
    setDraft({
      ...next,
      favoritedModels: draft.favoritedModels,
      contextWindow: draft.contextWindow,
      maxAgentSteps: draft.maxAgentSteps,
    });
  };
  const previousConfig = useRef(config.ai);
  const reset = useCallback((cfg = aiService.getConfig()) => {
    previousConfig.current = cfg;
    clear();
    invalidateModels();
    edits.current.clear();
    setDraft(providerDraft(cfg, cfg.provider, { [cfg.provider]: cfg }));
  }, []);
  useEffect(() => {
    if (previousConfig.current !== config.ai && config.ai) reset(config.ai);
    previousConfig.current = config.ai;
  }, [config.ai, reset]);
  async function discover() {
    const issue = providerIssue(draft, true);
    if (issue) {
      setStatus({ kind: "error", message: issue });
      return;
    }
    const snapshot = normalizeProvider(draft);
    const revision = ++scanningRef.current;
    const before = version.current;
    setScanning(true);
    setScanHint("");
    try {
      const result = await aiService.getModels(
        snapshot.baseUrl,
        snapshot.provider,
        snapshot.apiKey ?? "",
      );
      if (scanningRef.current !== revision) return;
      const names = Array.from(
        new Set(
          result
            .map((m) => m.name)
            .filter((name) => typeof name === "string" && !!name.trim()),
        ),
      );
      setModels(names);
      if (!names.length)
        setScanHint("No models found. Check the server or enter a model ID.");
      else if (
        version.current === before &&
        (!snapshot.model ||
          (localAddresses[snapshot.provider] &&
            !names.includes(snapshot.model)))
      )
        change({ model: names[0] });
    } catch {
      if (scanningRef.current === revision)
        setScanHint("Discovery failed. You can enter a model ID manually.");
    } finally {
      if (scanningRef.current === revision) setScanning(false);
    }
  }
  useEffect(
    () => () => {
      active.current?.abort();
      version.current++;
      scanningRef.current++;
    },
    [],
  );
  async function test() {
    const issue = providerIssue(draft);
    if (issue) {
      setStatus({ kind: "error", message: issue });
      return false;
    }
    clear();
    const snapshot = normalizeProvider(draft);
    const revision = version.current;
    const controller = (active.current = new AbortController());
    const timer = setTimeout(
      () => controller.abort(new Error("Request timed out")),
      30000,
    );
    setStatus({ kind: "testing", message: "Checking the selected model…" });
    try {
      const operation = async () => {
        if (isCliAgentProvider(snapshot.provider)) {
          const info = CLI_AGENT_PROVIDERS[snapshot.provider];
          const detection = (await detectCliAgents(true))[info.kind];
          if (!detection?.loggedIn)
            throw new Error(detection ? info.loginHint : info.installHint);
          return;
        }
        const answer = await aiService.streamAnswer(
          "Reply only with OK.",
          [],
          () => {},
          snapshot,
          controller.signal,
          [],
          "This is a connectivity check. Respond with OK.",
        );
        if (!answer.trim()) throw new Error("The model returned no text.");
      };
      await Promise.race([
        operation(),
        new Promise<never>((_, reject) =>
          controller.signal.addEventListener(
            "abort",
            () => reject(controller.signal.reason),
            { once: true },
          ),
        ),
      ]);
      if (version.current !== revision) return false;
      setStatus({
        kind: "verified",
        message: isCliAgentProvider(snapshot.provider)
          ? "CLI installed and signed in."
          : "Connected. The selected model responded.",
      });
      return true;
    } catch (e) {
      if (version.current === revision)
        setStatus({
          kind: "error",
          message: providerError(
            controller.signal.reason ?? e,
            snapshot.apiKey,
          ),
        });
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
  return {
    draft,
    select,
    change,
    status,
    setStatus,
    test,
    models,
    discover,
    scanning,
    scanHint,
    dirty,
    reset,
    cancel: clear,
  };
}
