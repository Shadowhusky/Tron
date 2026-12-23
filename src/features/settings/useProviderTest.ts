import { useEffect, useRef, useState } from "react";
import { aiService } from "../../services/ai";
import { CLI_AGENT_PROVIDERS, isCliAgentProvider } from "../../services/ai/cliAgent/providers";
import { runCliAgent } from "../../services/ai/cliAgent/runner";
import { providerError, providerIssue } from "../../services/ai/providerSetup";
import type { AIConfig } from "../../types";
import { kindOf } from "./providers";

export type TestResult =
  | { state: "idle" }
  | { state: "asking"; seconds: number }
  | { state: "replied"; seconds: number }
  | { state: "failed"; message: string };

const TIMED_OUT = "Timed out";
/** In seconds. Local models may have to load first, and an agent starts a whole program. */
const PATIENCE = { cloud: 30, server: 60, plan: 60, local: 120 };

async function ask(config: AIConfig, signal: AbortSignal): Promise<string> {
  if (!isCliAgentProvider(config.provider))
    return (await aiService.streamAnswer("Reply only with OK.", [], () => {}, "This is a connectivity check. Respond with OK.", config, signal)).content;
  const paths = await window.electron?.ipcRenderer?.invoke("config.getSystemPaths");
  const { text, isError } = await runCliAgent({
    provider: config.provider,
    prompt: "Reply only with OK.",
    cwd: paths?.home ?? "~",
    mode: config.provider === "claude-code" ? "plan" : "read-only",
    model: config.model === "default" ? undefined : config.model,
    signal,
    onEvent: () => {},
    requestPermission: async () => false,
  });
  if (isError) throw new Error(text);
  return text;
}

function explain({ provider, apiKey }: AIConfig, error: unknown) {
  const said = error instanceof Error ? error.message : "";
  if (!isCliAgentProvider(provider) || !said || said === TIMED_OUT) return providerError(error, apiKey);
  if (/log ?in|sign ?in|oauth|401/i.test(said)) return `${CLI_AGENT_PROVIDERS[provider].shortLabel} is not signed in any more.`;
  return said.slice(0, 160);
}

/** Sends one real message to the chosen model and times the reply. */
export function useProviderTest(config: AIConfig) {
  const [result, setResult] = useState<TestResult>({ state: "idle" });
  const running = useRef<AbortController | null>(null);

  // A reply only speaks for the connection it came through.
  const { provider, model, baseUrl, apiKey } = config;
  const asked = [provider, model, baseUrl, apiKey].join("\n");
  const [about, setAbout] = useState(asked);
  if (about !== asked) {
    setAbout(asked);
    setResult({ state: "idle" });
  }
  const giveUp = () => {
    const controller = running.current;
    running.current = null;
    controller?.abort();
  };
  useEffect(() => giveUp, [asked]);

  /** Resolves to how many seconds the reply took, or to null when none came. */
  const start = async (): Promise<number | null> => {
    giveUp();
    const issue = providerIssue(config);
    if (issue) {
      setResult({ state: "failed", message: issue });
      return null;
    }
    const controller = (running.current = new AbortController());
    const { signal } = controller;
    const began = performance.now();
    const elapsed = () => (performance.now() - began) / 1000;
    const patience = setTimeout(() => controller.abort(new Error(TIMED_OUT)), PATIENCE[kindOf(provider)] * 1000);
    const clock = setInterval(() => setResult({ state: "asking", seconds: Math.floor(elapsed()) }), 1000);
    setResult({ state: "asking", seconds: 0 });
    try {
      const gaveUp = new Promise<never>((_, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
      );
      const text = await Promise.race([ask(config, signal), gaveUp]);
      if (!text.trim()) throw new Error();
      if (running.current !== controller) return null;
      const seconds = elapsed();
      setResult({ state: "replied", seconds });
      return seconds;
    } catch (error) {
      if (running.current === controller) setResult({ state: "failed", message: explain(config, signal.reason ?? error) });
      return null;
    } finally {
      clearTimeout(patience);
      clearInterval(clock);
    }
  };

  const stop = () => {
    giveUp();
    setResult({ state: "idle" });
  };

  return { result, start, stop };
}
