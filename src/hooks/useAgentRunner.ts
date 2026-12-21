import { pause } from "../services/ai/agent/transport";
import { canSendInput } from "../services/terminalLink";
import { useState, useRef, useEffect, startTransition } from "react";
import type { TerminalSession, ApprovalKind, AttachedImage, AIConfig } from "../types";
import { aiService, type AgentContinuation } from "../services/ai";
import { readOnlyInstructions, withContext, type AssistantMode, type Attachment } from "../features/agent/assistant";
import { useHistory } from "../contexts/HistoryContext";
import { useAgent } from "../contexts/AgentContext";
import { useLayout } from "../contexts/LayoutContext";
import { useConfig } from "../contexts/ConfigContext";
import { IPC } from "../constants/ipc";
import { cleanContextForAI } from "../utils/contextCleaner";
import { buildOlderConversation } from "../utils/agentContext";
import { finalizeThinking, retractThought } from "../utils/agentThread";
import { contextCharsFor, conversationBudgetChars } from "../utils/modelContext";
import { classifyCommand } from "../utils/dangerousCommand";
import { isWindows } from "../utils/platform";
import { readScreenBuffer, isAlternateBuffer } from "../services/terminalBuffer";
import { getRemoteConnection } from "../services/remote-bridge";
import { CLI_AGENT_PROVIDERS, isCliAgentProvider, resolveCliMode, type CliAgentProvider } from "../services/ai/cliAgent/providers";
import { describePermission, runCliAgent, type CliPermissionRequest } from "../services/ai/cliAgent/runner";
import { restartClock, stampTimes } from "../features/agent/stampTimes";
import { applyCliEvent, closeOpenSteps } from "../services/ai/cliAgent/thread";
import type { CliAgentEvent } from "../services/ai/cliAgent/normalize";

/**
 * Extracts agent orchestration logic from the terminal pane component.
 * Manages running agent tasks, command execution, and permission handling.
 */
export function useAgentRunner(
  sessionId: string,
  session: TerminalSession | undefined,
) {
  const {
    updateSession,
    // @ts-ignore
    addInteraction,
    renameTab,
    isTabTitleLocked,
    lockTabTitle,
  } = useLayout();
  const { addToHistory } = useHistory();
  const { aiBehavior } = useConfig();
  const {
    agentThread,
    setAgentThread,
    isAgentRunning,
    setIsAgentRunning,
    isThinking,
    setIsThinking,
    pendingCommand,
    setPendingCommand,
    permissionResolve,
    setPermissionResolve,
    alwaysAllowSession,
    setAlwaysAllowSession,
    isOverlayVisible,
    setIsOverlayVisible,
    thinkingEnabled,
    setThinkingEnabled,
    registerAbortController,
    cliSession,
    setCliSession,
  } = useAgent(sessionId);

  // Model capabilities state — null means "unknown" (cloud providers), [] means "known but none"
  const [modelCapabilities, setModelCapabilities] = useState<string[] | null>(null);

  // Persisted agent state for resuming after ask_question
  const continuationRef = useRef<AgentContinuation | null>(null);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  // Streaming throttle — buffers token-level setAgentThread calls (max ~10/sec)
  const streamBufferRef = useRef<{
    output: string | null;
    step: string | null;
    timer: ReturnType<typeof setTimeout> | null;
    lastFlush: number;
  }>({ output: null, step: null, timer: null, lastFlush: 0 });

  const flushStreamBuffer = () => {
    const buf = streamBufferRef.current;
    if (buf.timer) { clearTimeout(buf.timer); buf.timer = null; }
    if (buf.output == null) return;
    const output = buf.output;
    const stepType = buf.step;
    buf.output = null;
    buf.step = null;
    buf.lastFlush = Date.now();

    startTransition(() => {
      if (stepType === "streaming_thinking") {
        setAgentThread((prev) => {
          const lastIdx = prev.length - 1;
          if (lastIdx >= 0 && prev[lastIdx].step === "thinking") {
            const updated = [...prev];
            updated[lastIdx] = { step: "thinking", output };
            return updated;
          }
          return [...prev, { step: "thinking", output }];
        });
      } else {
        setAgentThread((prev) => {
          const lastIdx = prev.length - 1;
          if (lastIdx >= 0 && prev[lastIdx].step === "streaming") {
            const updated = [...prev];
            updated[lastIdx] = { step: "streaming", output, payload: { plainText: stepType === "streaming_plain" } };
            return updated;
          }
          return [...prev, { step: "streaming", output, payload: { plainText: stepType === "streaming_plain" } }];
        });
      }
    });
  };

  const clearStreamBuffer = () => {
    const buf = streamBufferRef.current;
    if (buf.timer) { clearTimeout(buf.timer); buf.timer = null; }
    buf.output = null;
    buf.step = null;
  };

  // Fetch capabilities when model changes (session-level or global)
  const effectiveModel = session?.aiConfig?.model || aiService.getConfig().model;
  const effectiveProvider = session?.aiConfig?.provider || aiService.getConfig().provider;
  // Re-check capabilities when a thinking model is detected at runtime
  const [thinkingBump, setThinkingBump] = useState(0);
  useEffect(() => {
    const handler = (e: Event) => {
      const { provider, model } = (e as CustomEvent).detail;
      if (provider === effectiveProvider && model === effectiveModel) {
        setThinkingBump((n) => n + 1);
      }
    };
    window.addEventListener("tron:thinkingModelDetected", handler);
    return () => window.removeEventListener("tron:thinkingModelDetected", handler);
  }, [effectiveProvider, effectiveModel]);
  useEffect(() => {
    if (effectiveModel && (effectiveProvider === "ollama" || effectiveProvider === "lmstudio")) {
      const baseUrl = session?.aiConfig?.baseUrl || aiService.getConfig().baseUrl;
      aiService.getModelCapabilities(effectiveModel, baseUrl, effectiveProvider).then((caps) => {
        // Also check runtime-detected thinking models (from <think> tags seen in previous responses)
        if (!caps.includes("thinking") && aiService.isDetectedThinkingModel(effectiveProvider, effectiveModel)) {
          caps.push("thinking");
        }
        setModelCapabilities(caps);
      });
    } else if (effectiveModel) {
      const m = effectiveModel.toLowerCase();
      const caps: string[] = [];
      if (
        effectiveProvider === "anthropic" || effectiveProvider === "anthropic-compat" ||
        effectiveProvider === "openai-compat" ||                           // Local models commonly support thinking
        /\b(o[134]|reasoner|thinking|r1|qwq|qwen)\b/.test(m) ||
        /\bgemini.*\b/.test(m)
      ) {
        caps.push("thinking");
      }
      if (
        effectiveProvider === "anthropic" || effectiveProvider === "anthropic-compat" ||
        effectiveProvider === "openai" ||
        effectiveProvider === "gemini" ||
        /\b(claude-3|gpt-4|gemini|pixtral|llava)\b/.test(m)
      ) {
        caps.push("vision");
      }
      if (!caps.includes("thinking") && effectiveProvider && aiService.isDetectedThinkingModel(effectiveProvider, effectiveModel)) {
        caps.push("thinking");
      }
      setModelCapabilities(caps);
    } else {
      setModelCapabilities([]);
    }
  }, [effectiveModel, effectiveProvider, thinkingBump]);


  // "Always allow" skips prompts for everything except truly destructive
  // (danger-level) commands; warning-level is covered by the user's explicit
  // opt-in. Warning/danger UI distinction still comes from PermissionRequest.
  const requiresPrompt = (command: string) =>
    !alwaysAllowRef.current || classifyCommand(command)?.level === "danger";

  // Ref to track latest alwaysAllowSession inside async closures
  const alwaysAllowRef = useRef(alwaysAllowSession);
  useEffect(() => {
    alwaysAllowRef.current = alwaysAllowSession;
  }, [alwaysAllowSession]);

  /**
   * Write a command to the terminal.
   * @param cmd The command string
   * @param skipInterrupt If true, skips sending Ctrl+C (useful for injecting comments/context without resetting prompt)
   */
  const writeCommandToTerminal = async (
    cmd: string, skipInterrupt = false, addNewLine = true, signal?: AbortSignal,
  ) => {
    const write = (data: string) => {
      signal?.throwIfAborted();
      if (!window.electron || !canSendInput(sessionId)) throw new Error("Terminal disconnected. Check its state before retrying.");
      window.dispatchEvent(new CustomEvent("tron:externalWrite", {detail: sessionId}));
      window.electron.ipcRenderer.send(IPC.TERMINAL_WRITE, {id:sessionId, data});
    };
    if (!skipInterrupt) {
      write("\x03");
      await pause(80,signal);
      write(isWindows() ? "\x1b" : "\x15");
      if (isWindows()) await pause(50,signal);
    }
    write(addNewLine ? cmd + "\r" : cmd);
  };

  const handleCommand = async (
    cmd: string,
    queueCallback?: (item: { type: "command"; content: string }) => void,
  ) => {
    if (isAgentRunning && queueCallback) {
      queueCallback({ type: "command", content: cmd });
      return;
    }

    if (!isTabTitleLocked(sessionId) && sessionId && session?.title === "Terminal") {
      const cmdStr = cmd.trim();
      const title = cmdStr.length > 20 ? cmdStr.substring(0, 20) + "..." : cmdStr;
      renameTab(sessionId, title);
    }

    if (!canSendInput(sessionId)) return;
    await writeCommandToTerminal(cmd, true);
    addToHistory(cmd);
  };

  /** Execute a command via execInTerminal() and display result in agent overlay. */
  const handleCommandInOverlay = async (
    cmd: string,
    queueCallback?: (item: { type: "command"; content: string }) => void,
  ) => {
    if (isAgentRunning && queueCallback) {
      queueCallback({ type: "command", content: cmd });
      return;
    }

    if (!isTabTitleLocked(sessionId) && sessionId && session?.title === "Terminal") {
      const cmdStr = cmd.trim();
      const title = cmdStr.length > 20 ? cmdStr.substring(0, 20) + "..." : cmdStr;
      renameTab(sessionId, title);
    }

    if (!window.electron) return;

    addToHistory(cmd);
    setIsOverlayVisible(true);

    // Add executing step
    setAgentThread((prev) => [...prev, { step: "executing", output: cmd }]);

    try {
      // Use execInTerminal to run in the visible PTY and capture output
      // This handles writing to the terminal internally, so we don't need writeCommandToTerminal here
      const result = await window.electron.ipcRenderer.invoke(IPC.TERMINAL_EXEC_IN_TERMINAL, {
        sessionId,
        command: cmd,
      });

      let output = result.stdout || "";
      const exitCode = result.exitCode;

      // Handle timeout (exitCode 124)
      if (exitCode === 124) {
        output = output || "(Long-running process — still running in terminal)";
        setAgentThread((prev) => {
          const updated = [...prev];
          for (let j = updated.length - 1; j >= 0; j--) {
            if (updated[j].step === "executing") {
              updated[j] = { step: "executed", output: cmd + "\n---\n" + output };
              break;
            }
          }
          return updated;
        });
      } else if (exitCode !== 0) {
        output = result.stderr || output || "Command failed";
        setAgentThread((prev) => {
          const updated = [...prev];
          for (let j = updated.length - 1; j >= 0; j--) {
            if (updated[j].step === "executing") {
              updated[j] = { step: "failed", output: cmd + "\n---\n" + output };
              break;
            }
          }
          return updated;
        });
      } else {
        if (!output.trim())
          output = "(Command executed successfully with no output)";
        setAgentThread((prev) => {
          const updated = [...prev];
          for (let j = updated.length - 1; j >= 0; j--) {
            if (updated[j].step === "executing") {
              updated[j] = {
                step: "executed",
                output: cmd + "\n---\n" + output,
              };
              break;
            }
          }
          return updated;
        });
      }
    } catch (err: any) {
      setAgentThread((prev) => {
        const updated = [...prev];
        for (let j = updated.length - 1; j >= 0; j--) {
          if (updated[j].step === "executing") {
            updated[j] = {
              step: "failed",
              output: cmd + "\n---\n" + err.message,
            };
            break;
          }
        }
        return updated;
      });
    }
  };

  // Cooldown ref to prevent rapid-fire agent runs (e.g. on error loops)
  const lastAgentRunRef = useRef(0);

  /** One turn on a Claude Code / Codex backend — the CLI owns the agent loop;
   *  Tron renders its events, answers its permission prompts and stops it. */
  const runCliAgentTurn = async (
    cfg: AIConfig,
    provider: CliAgentProvider,
    prompt: string,
    images: AttachedImage[] | undefined,
    controller: AbortController,
    shouldGenerateTitle: boolean,
  ) => {
    const label = CLI_AGENT_PROVIDERS[provider].shortLabel;
    const finish = () => {
      setIsAgentRunning(false);
      setIsThinking(false);
      window.dispatchEvent(new CustomEvent("tron:agent-activity", { detail: { sessionId, running: false } }));
    };
    const fail = (message: string) => {
      setAgentThread((prev) => [...closeOpenSteps(prev), { step: "error", output: message }]);
      finish();
    };
    if (session?.sshProfileId || session?.remoteUrl) {
      fail(`${label} runs on this computer, so it can't work in a remote pane. Pick another provider for this pane, or use a local tab.`);
      return;
    }
    if (sessionId) addInteraction(sessionId, { role: "user", content: prompt, timestamp: Date.now() });

    let cwd = "";
    try {
      cwd = (await window.electron?.ipcRenderer?.invoke(IPC.TERMINAL_GET_CWD, sessionId)) || "";
    } catch { /* fall back to the session's last known cwd */ }
    cwd = cwd || session?.cwd || "";
    const screen = readScreenBuffer(sessionId, 40)?.trim();
    const fullPrompt = [
      `[Sent from the Tron terminal app. The user's pane is at: ${cwd || "unknown"}]`,
      screen ? `Recent output in that pane:\n\`\`\`\n${screen.slice(-4000)}\n\`\`\`` : "",
      prompt,
    ].filter(Boolean).join("\n\n");

    // Token deltas are batched (~10 renders/s); structural events flush at once.
    // After Stop nothing is applied: stopAgent() already closed the thread.
    let pending: CliAgentEvent[] = [];
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stopped = () => controller.signal.aborted;
    const flush = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      if (!pending.length || stopped()) {
        pending = [];
        return;
      }
      const batch = pending;
      pending = [];
      startTransition(() => setAgentThread((prev) => stampTimes(prev, batch.reduce(applyCliEvent, prev))));
    };
    const onEvent = (ev: CliAgentEvent) => {
      if (stopped()) return;
      if (ev.type === "session") {
        setCliSession({ provider, id: ev.id, cwd });
        return;
      }
      if (ev.type === "permission" || ev.type === "permission_cancel") return;
      if (ev.type === "thinking_start" || ev.type === "thinking_delta") setIsThinking(true);
      else if (ev.type === "thinking_end" || ev.type === "text_delta" || ev.type === "tool_start") setIsThinking(false);
      pending.push(ev);
      if (ev.type === "text_delta" || ev.type === "thinking_delta") {
        if (!timer) timer = setTimeout(flush, 100);
      } else {
        flush();
      }
    };
    const requestPermission = async (req: CliPermissionRequest, signal?: AbortSignal) => {
      // Approving a plan starts implementation — never implied by "always allow".
      const needsPrompt = req.tool === "ExitPlanMode"
        || (req.tool === "Bash" ? requiresPrompt(String(req.input.command ?? "")) : !alwaysAllowRef.current);
      if (!needsPrompt) return true;
      flush();
      setPendingCommand(describePermission(provider, req), req.tool === "Bash" ? "command" : req.tool === "ExitPlanMode" ? "plan" : "tool");
      const allowed = await new Promise<boolean>((resolve) => {
        setPermissionResolve(resolve);
        // The CLI withdrew the request — take the prompt down.
        signal?.addEventListener("abort", () => resolve(false), { once: true });
      });
      setPendingCommand(null);
      setPermissionResolve(null);
      return allowed;
    };

    // Claude keeps transcripts per project folder, so a conversation started in
    // another directory can't be resumed from this one.
    const resumeId = cliSession?.provider === provider && cliSession.cwd === cwd ? cliSession.id : undefined;

    try {
      const result = await runCliAgent({
        provider,
        prompt: fullPrompt,
        cwd,
        mode: resolveCliMode(
          provider,
          cfg.cliMode ?? (aiService.getConfig().provider === provider ? aiService.getConfig().cliMode : undefined),
        ),
        model: cfg.model,
        resumeId,
        images: images?.map((img) => ({ base64: img.base64, mediaType: img.mediaType })),
        signal: controller.signal,
        onEvent,
        requestPermission,
      });
      if (result.aborted) {
        flush(); // drops anything batched — stopAgent() already recorded the stop
        if (result.sessionId) setCliSession({ provider, id: result.sessionId, cwd });
        return;
      }
      flush();
      if (result.sessionId) setCliSession({ provider, id: result.sessionId, cwd });
      finish();
      if (sessionId && result.text) {
        addInteraction(sessionId, { role: "agent", content: result.text, timestamp: Date.now() });
      }
      if (shouldGenerateTitle && !result.isError && !isTabTitleLocked(sessionId)) {
        aiService.generateTabTitle(`${prompt}\n[AGENT RESPONSE]: ${result.text.slice(0, 200)}`, cfg).then((t) => {
          if (t && !isTabTitleLocked(sessionId)) {
            renameTab(sessionId, t);
            lockTabTitle(sessionId);
          }
        });
      }
    } catch (err: unknown) {
      flush();
      if (controller.signal.aborted) return;
      const message = err instanceof Error ? err.message : String(err);
      // A resume that dies without a result (transcript gone, folder moved)
      // would fail every later turn too — start fresh next time.
      const resumeFailed = !!resumeId && /without finishing/.test(message);
      if (resumeFailed) setCliSession(undefined);
      fail(`${label}: ${message}${resumeFailed ? "\n\nThe previous conversation couldn't be continued — your next message starts a new one." : ""}`);
    }
  };

  /** Returns true when the prompt was accepted (queued or a run started).
   *  False = silently rejected (empty / throttled) — callers draining a queue
   *  MUST re-queue the item instead of letting it drop. */
  const handleAgentRun = async (
    prompt: string,
    queueCallback?: (item: { type: "agent"; content: string; images?: AttachedImage[] }) => void,
    images?: AttachedImage[],
    opts?: { fromQueue?: boolean; mode?: AssistantMode; attachment?: Attachment | null },
  ): Promise<boolean> => {
    if (isAgentRunning && queueCallback) {
      queueCallback({ type: "agent", content: prompt, images });
      return true;
    }
    if (isAgentRunning) {
      // No queue to fall back on — refuse to start a concurrent run. Queue
      // drains hit this when a run raced in; they re-queue the item and retry.
      return false;
    }

    // Guard: reject empty prompts (unless images are attached)
    const hasImages = images && images.length > 0;
    if (!prompt.trim() && !hasImages) {
      console.warn("handleAgentRun: ignoring empty prompt");
      return false;
    }

    // Cooldown: prevent rapid-fire runs (min 500ms between starts). Queue
    // drains are exempt — they are paced by isAgentRunning transitions, and
    // throttling one used to silently DROP the dequeued prompt.
    if (!canSendInput(sessionId)) return false;
    const now = Date.now();
    if (!opts?.fromQueue && now - lastAgentRunRef.current < 500) {
      console.warn("handleAgentRun: throttled (too fast)");
      return false;
    }
    lastAgentRunRef.current = now;

    const mode = opts?.mode ?? "agent";
    const readOnly = mode !== "agent";
    const cliConfig = session?.aiConfig ?? aiService.getConfig();
    // Do not fall back to a tool-capable CLI when the user asked for a tool-free response.
    if (readOnly && isCliAgentProvider(cliConfig.provider)) return false;
    // Create and register controller
    const controller = new AbortController();
    registerAbortController(controller);
    controller.signal.addEventListener("abort", () => {
      const buf = streamBufferRef.current;
      if (buf.timer) clearTimeout(buf.timer);
      buf.timer = null;
      buf.output = null;
    }, { once: true });

    setIsAgentRunning(true);
    window.dispatchEvent(new CustomEvent("tron:agent-activity", { detail: { sessionId, running: true } }));
    const modelSupportsThinking = modelCapabilities?.includes("thinking") ?? false;
    if (!readOnly && thinkingEnabled && modelSupportsThinking) {
      setIsThinking(true);
    }
    setIsOverlayVisible(true);

    // Add a run separator (always, including first run) — encode images if present
    const separatorOutput = images && images.length > 0
      ? prompt + "\n---images---\n" + JSON.stringify(images.map(img => ({ base64: img.base64, mediaType: img.mediaType, name: img.name })))
      : prompt;
    setAgentThread((prev) => [...prev, { step: "separator", output: separatorOutput, payload: { mode, context: opts?.attachment?.label, cwd: session?.cwd, startedAt: Date.now() } }]);
    const userPrompt = prompt;
    prompt = withContext(prompt, opts?.attachment ?? null);

    // Tab title will be generated after agent finishes (local models can't handle concurrent requests)
    const shouldGenerateTitle = !isTabTitleLocked(sessionId) && sessionId && prompt.trim() && aiBehavior.aiTabTitles;

    if (isCliAgentProvider(cliConfig.provider)) {
      await runCliAgentTurn(cliConfig, cliConfig.provider, prompt, images, controller, !!shouldGenerateTitle);
      return true;
    }

    // Tool-free turns never collect shell history, enumerate files or invoke the agent.
    if (readOnly || images?.length) {
      // Build conversation history from recent interactions so model has context
      const recentInteractions = (session?.interactions || []).slice(-10);
      const conversationHistory = recentInteractions.map((i) => ({
        role: i.role === "user" ? "user" as const : "assistant" as const,
        content: i.content,
      }));

      try {
        let accumulated = "";
        const result = await aiService.streamAnswer(
          prompt,
          images ?? [],
          (token) => {
            if (controller.signal.aborted) return;
            accumulated += token;
            // Throttle: buffer streaming updates instead of calling setAgentThread per token
            const buf = streamBufferRef.current;
            buf.output = accumulated;
            buf.step = "streaming_plain";
            const now = Date.now();
            const elapsed = now - buf.lastFlush;
            if (elapsed >= 100) {
              flushStreamBuffer();
            } else if (!buf.timer) {
              buf.timer = setTimeout(flushStreamBuffer, 100 - elapsed);
            }
          },
          session?.aiConfig,
          controller.signal,
          conversationHistory,
          readOnly ? readOnlyInstructions(mode) : undefined,
        );
        if (controller.signal.aborted) return true;
        flushStreamBuffer(); // Flush remaining buffer before finalizing
        const finalText = result || accumulated || "The model returned an empty response.";
        setAgentThread((prev) => {
          const updated = [...prev];
          if (updated.at(-1)?.step === "streaming") updated.pop();
          return [...updated, { step: "done", output: finalText, payload: { mode } }];
        });
        // Persist to session interactions using addInteraction (avoids stale closure)
        if (sessionId) {
          addInteraction(sessionId, { role: "user", content: userPrompt, timestamp: Date.now() });
          addInteraction(sessionId, { role: "agent", content: finalText, timestamp: Date.now() });
        }
      } catch (error: any) {
        if (!controller.signal.aborted) {
          flushStreamBuffer();
          setAgentThread((prev) => [
            ...(prev.at(-1)?.step === "streaming" ? prev.slice(0, -1) : prev),
            { step: "error", output: `Error: ${error.message}` },
          ]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsAgentRunning(false);
          window.dispatchEvent(new CustomEvent("tron:agent-activity", { detail: { sessionId, running: false } }));
          setIsThinking(false);
        }
      }
      return true;
    }

    // Check if this is a continuation from a previous ask_question
    const currentContinuation = continuationRef.current;
    continuationRef.current = null;

    try {
      // 0. Persist User Prompt to Session State (Invisible Context)
      if (sessionId && prompt.trim()) {
        const currentInteractions = session?.interactions || [];
        updateSession(sessionId, {
          interactions: [
            ...currentInteractions,
            { role: "user", content: prompt, timestamp: Date.now() },
          ],
        });
      }

      let finalPrompt: string;

      if (currentContinuation) {
        // Continuing from a question — pass raw answer, history is in continuation
        finalPrompt = prompt;
      } else {
        // 1. Fetch & Clean Session History & Environment
        let sessionHistory = "";
        let cwd = "";
        let systemPathsStr = "";

        let projectFiles = "";

        if (window.electron) {
          const isRemote = !!session?.remoteUrl;
          const isSSH = !!session?.sshProfileId;
          const isRemoteOrSSH = isRemote || isSSH;

          // For remote/SSH sessions, always use Unix commands (remote servers are Linux/macOS).
          // Only use PowerShell commands for local Windows sessions.
          const useWindowsCommands = !isRemoteOrSSH && isWindows();
          const listCommand = useWindowsCommands
            ? 'Get-ChildItem -Recurse -Depth 2 -Name -Exclude node_modules,.git,dist,.next,__pycache__,venv,.venv,build | Select-Object -First 100'
            : "find . -maxdepth 3 -not -path '*/node_modules/*' -not -path '*/.git/*' -not -path '*/dist/*' -not -path '*/.next/*' -not -path '*/__pycache__/*' -not -path '*/venv/*' -not -path '*/.venv/*' -not -path '*/build/*' 2>/dev/null | head -100";

          // For remote server tabs, fetch system paths from the remote server.
          // config.getSystemPaths is not session-routed, so we must invoke it
          // directly on the remote connection.
          const remoteConn = isRemote ? getRemoteConnection(sessionId) : null;
          const pathsFetcher = remoteConn
            ? remoteConn.invoke("config.getSystemPaths").catch(() => null)
            : isSSH
              ? Promise.resolve(null) // SSH sessions don't need local system paths
              : window.electron.ipcRenderer.invoke(IPC.CONFIG_GET_SYSTEM_PATHS).catch(() => null);

          // Run fetches in parallel for speed
          const [rawHistory, fetchedCwd, paths, dirListing, sysInfo] = await Promise.all([
            window.electron.ipcRenderer.invoke(IPC.TERMINAL_GET_HISTORY, sessionId),
            window.electron.ipcRenderer.invoke(IPC.TERMINAL_GET_CWD, sessionId),
            pathsFetcher,
            // Get project file listing so the agent knows what already exists
            window.electron.ipcRenderer.invoke(IPC.TERMINAL_EXEC, {
              sessionId,
              command: listCommand,
            }).catch(() => null),
            window.electron.ipcRenderer.invoke(IPC.TERMINAL_GET_SYSTEM_INFO, sessionId).catch(() => null),
          ]);

          sessionHistory = cleanContextForAI(rawHistory);
          cwd = fetchedCwd || "";

          if (dirListing?.stdout) {
            projectFiles = dirListing.stdout.trim();
          }

          if (paths) {
            systemPathsStr = `
System Paths:
- Home: ${paths.home}
- Desktop: ${paths.desktop}
- Documents: ${paths.documents}
- Downloads: ${paths.downloads}
- Temp: ${paths.temp}
`;
          }

          if (sysInfo) {
            const platformNames: Record<string, string> = {
              darwin: "macOS", win32: "Windows", linux: "Linux",
            };
            const remoteLabel = isSSH ? " [Remote SSH Session]" : isRemote ? " [Remote Server]" : "";
            systemPathsStr += `\nSystem: ${platformNames[sysInfo.platform] || sysInfo.platform} (${sysInfo.arch}), Shell: ${sysInfo.shell}${remoteLabel}\n`;
          }

          // Remote sessions: inform agent about remote context
          if (isSSH) {
            systemPathsStr += `\n[REMOTE SSH SESSION] You are connected to a remote machine via SSH. All commands (execute_command, run_in_terminal) run on the remote host. All file tools (read_file, write_file, edit_file, list_dir, search_dir) work on the remote host.\n`;
          } else if (isRemote) {
            systemPathsStr += `\n[REMOTE SERVER] You are connected to a remote Tron server. All commands and file operations run on the remote host, not the local machine.\n`;
          }
        }

        // 2. Context Compression
        const contextLimit =
          session?.aiConfig?.contextWindow ||
          aiService.getConfig().contextWindow ||
          16000;

        if (session?.contextSummary) {
          // After summarization, terminal history was cleared — sessionHistory is only new output.
          sessionHistory = sessionHistory.trim()
            ? `[PREVIOUS CONTEXT SUMMARIZED]\n${session.contextSummary}\n\n[RECENT TERMINAL OUTPUT]\n${sessionHistory}`
            : `[PREVIOUS CONTEXT SUMMARIZED]\n${session.contextSummary}`;
        } else if (sessionHistory.length > contextLimit) {
          const summary = await aiService.summarizeContext(
            sessionHistory.slice(-contextLimit),
            "moderate",
          );
          sessionHistory = `[CONTEXT SUMMARIZED]\n${summary}`;
        }

        // 3. Construct Augmented Prompt with Prior Agent Interactions
        // session?.interactions may be stale (from render closure), so read from
        // the interactions we know exist at this point — the current prompt was
        // just added but may not be reflected in `session` yet.
        //
        // We split prior interactions into TWO sections so the model anchors
        // follow-up prompts ("find more", "do it again", "fix that") on the
        // IMMEDIATELY PRECEDING agent response instead of latching onto an
        // older, easier-to-handle task earlier in the list (observed bug:
        // after a network scan finished and the user said "find more", the
        // agent jumped back to a 2-tasks-earlier web search about CS:GO).
        //
        // Section A — older history (last 6 minus the latest pair), truncated
        //             to 80 chars. Just enough for distant references.
        // Section B — the LAST exchange (most recent user prompt + the agent's
        //             reply), shown with much higher fidelity (up to 600 chars
        //             on the agent response) so the model can correctly
        //             interpret a follow-up.
        const allInteractions = session?.interactions || [];
        // Exclude the just-pushed prompt itself (the CURRENT TASK below) so
        // we don't double-show it.
        const nonCurrent = allInteractions.filter(
          (i) => !(i.role === "user" && typeof i.content === "string" && i.content === prompt),
        );
        // Pull off the most-recent (user, agent) pair if present.
        let lastAgent: typeof allInteractions[number] | null = null;
        let lastUserBeforeAgent: typeof allInteractions[number] | null = null;
        for (let k = nonCurrent.length - 1; k >= 0; k--) {
          const m = nonCurrent[k];
          if (!lastAgent && m.role === "agent") {
            lastAgent = m;
            // Walk back to the user prompt that triggered it.
            for (let j = k - 1; j >= 0; j--) {
              if (nonCurrent[j].role === "user") {
                lastUserBeforeAgent = nonCurrent[j];
                break;
              }
            }
            break;
          }
        }
        // How much of the earlier conversation we can afford depends on the
        // model, not on a fixed 6-turn / 80-char rule. A 200k-token cloud model
        // carries the whole thing verbatim; a small local model still gets the
        // clipped summaries it can fit.
        const contextChars = contextCharsFor(
          session?.aiConfig?.model || aiService.getConfig().model,
          session?.aiConfig?.contextWindow || aiService.getConfig().contextWindow,
        );
        const olderInteractions = buildOlderConversation(
          nonCurrent.filter((i) => i !== lastAgent && i !== lastUserBeforeAgent),
          conversationBudgetChars(contextChars),
        );

        const lastUserText = (lastUserBeforeAgent?.content as string) || "";
        const lastAgentText = (lastAgent?.content as string) || "";
        const lastUserSummary =
          lastUserText.length > 200 ? lastUserText.slice(0, 200) + "…" : lastUserText;
        const lastAgentSummary =
          lastAgentText.length > 600 ? lastAgentText.slice(0, 600) + "…" : lastAgentText;

        const olderSection = olderInteractions
          ? `\n[OLDER CONVERSATION — distant context, do NOT re-execute]\n${olderInteractions}\n`
          : "";
        const lastExchangeSection = lastAgent
          ? `\n[IMMEDIATELY PRECEDING EXCHANGE — the CURRENT TASK is most likely a follow-up to THIS, not to older tasks]\nUser: ${lastUserSummary}\nAgent: ${lastAgentSummary}\n`
          : "";

        const interactionContext = olderSection + lastExchangeSection;

        if (images && images.length > 0) {
          // Image analysis mode: strip noisy terminal context to avoid the model
          // latching onto project files / history and executing random commands.
          // Put the image instruction front-and-center.
          finalPrompt = `[IMAGE ANALYSIS — READ CAREFULLY]
The user has attached ${images.length} image(s). The images are ALREADY EMBEDDED in this message — you can SEE them directly as inline visual content. You do NOT need to open, read, or access any files. Do NOT use read_file, execute_command, or ls to find the images. They are RIGHT HERE in this conversation.

Current Working Directory: ${cwd || "Unknown"}

User: ${prompt}

Respond with {"tool":"final_answer","content":"your detailed description of what you see in the image(s), plus any response to the user's request"}. If the user explicitly asks you to perform actions based on the image (e.g. "implement this design"), you may then use other tools AFTER first describing what you see.`;
        } else {
          // Vague follow-up cue: short prompts like "find more", "do it again",
          // "try harder", "what about X" almost always refer to the immediately
          // preceding agent action. Detect this so we can flag it explicitly
          // — the model otherwise picks the most "interesting" earlier task.
          const isVagueFollowUp =
            lastAgent &&
            prompt.trim().length <= 80 &&
            /^(find more|do it again|try (again|harder|smarter|.{0,30}? more)|more|continue|keep going|go on|next|again|what about|how about|why not|fix that|do that|run that|same thing|like before|the same)\b/i.test(
              prompt.trim(),
            );
          const followUpHint = isVagueFollowUp
            ? "\nThis prompt is a short follow-up phrase. It refers to the IMMEDIATELY PRECEDING EXCHANGE shown above, NOT to any older task. Do not switch topics."
            : "";
          finalPrompt = `
[ENVIRONMENT]
Date: ${new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })}
Current Working Directory: ${cwd || "Unknown"}${systemPathsStr}
${projectFiles ? `\n[PROJECT FILES]\n${projectFiles}\n` : ""}
[TERMINAL OUTPUT]
${sessionHistory}
${interactionContext}
[CURRENT TASK — focus ONLY on this; if it is a follow-up, it follows the IMMEDIATELY PRECEDING EXCHANGE above, NOT older tasks]${followUpHint}
${prompt}
`;
        }
      } // end else (new run — not continuing from question)

      const assertLive = () => {
        controller.signal.throwIfAborted();
        if (!canSendInput(sessionId)) throw new Error("Terminal disconnected. Review the session before retrying.");
      };
      const requestPermission = async (description: string, kind: ApprovalKind = "command") => {
        const file = kind === "file";
        assertLive();
        if (file ? alwaysAllowRef.current : !requiresPrompt(description)) return;
        setPendingCommand(description, kind);
        const allowed = await new Promise<boolean>(resolve => setPermissionResolve(resolve));
        controller.signal.throwIfAborted();
        setPendingCommand(null);
        setPermissionResolve(null);
        if (!allowed) throw new Error(file ? "User denied file operation." : "User denied command execution.");
        assertLive();
      };
      assertLive();
      const finalAnswer = await aiService.runAgent(
        finalPrompt,
        async (cmd) => {
          // Helper: Check Permissions — use ref for latest value
          // Dangerous commands always require confirmation, even with auto-exec on
          await requestPermission(cmd);
          assertLive();

          if (!sessionId) {
            throw new Error("No terminal session found.");
          }

          addToHistory(cmd.trim());

          // Execute via execInTerminal (runs in PTY, captures output)
          const result = await window.electron.ipcRenderer.invoke(IPC.TERMINAL_EXEC_IN_TERMINAL, {
            sessionId,
            command: cmd,
          });

          // Timeout — process is still running (not killed). Agent should monitor with read_terminal.
          if (result.exitCode === 124) {
            const partial = result.stdout || "";
            // Prefix with __TIMEOUT__ so agent loop knows to set terminalBusy = true
            const msg = partial
              ? `(Command is still running — this is normal for long operations like docker, builds, installs. Output so far:)\n${partial}\n\n(Use read_terminal to monitor progress. The process may take several minutes. Do NOT run another execute_command or Ctrl+C — wait patiently.)`
              : "(Command is running with no output yet. Use read_terminal to check progress — it may take a while.)";
            return "__TIMEOUT__" + msg;
          }

          // Error
          if (result.exitCode !== 0) {
            throw new Error(
              `Exit Code ${result.exitCode}: ${result.stderr || result.stdout || "Command failed"}`,
            );
          }

          // Success
          return result.stdout || "(Command executed successfully with no output)";
        },
        async (cmd: string, isRawInput?: boolean, checkPerm?: boolean) => {
          // writeToTerminal: used for run_in_terminal AND send_text
          // Raw input can submit an entire line. Show the user any keystrokes before writing.
          // For run_in_terminal (isRawInput=true, checkPerm=true): check permission, then raw write
          if (isRawInput) {
            if (checkPerm) {
              await requestPermission(cmd.replace(/\r$/, ""));
            } else if (cmd) {
              const names: Record<string,string> = {
                "\x03":"Ctrl+C","\x04":"Ctrl+D","\x15":"Ctrl+U","\x1b":"Esc",
                "\r":"Enter","\n":"Enter","\t":"Tab","\x7f":"Backspace",
              };
              const visible = cmd.replace(/[\x00-\x1f\x7f]/g,ch =>
                "[" + (names[ch] || JSON.stringify(ch).slice(1,-1)) + "]"
              );
              await requestPermission(visible.trim() ? visible : "[Space]", "keys");
            }
            assertLive();
            window.dispatchEvent(new CustomEvent("tron:externalWrite", {detail:sessionId}));
            // For run_in_terminal: clear any user-typed text before injecting command
            const sendRawCmd = () => {
              window.electron.ipcRenderer.send(IPC.TERMINAL_WRITE, {
                id: sessionId,
                data: cmd,
              });
              if (checkPerm) addToHistory(cmd.replace(/\r$/, "").trim());
            };
            if (checkPerm) {
              window.electron.ipcRenderer.send(IPC.TERMINAL_WRITE, {
                id: sessionId,
                data: isWindows() ? "\x1b" : "\x15", // Esc for Win, Ctrl+U for Unix
              });
              // On Windows, delay so PSReadLine processes Esc as standalone keypress
              if (isWindows()) {
                await new Promise((r) => setTimeout(r, 50));
              }
            }
            assertLive();
            sendRawCmd();
            return;
          }

          // For other commands: check permission, send with Ctrl+C prefix
          // Dangerous commands always require confirmation, even with auto-exec on
          await requestPermission(cmd);
          assertLive();

          const cleaned = cmd.endsWith("\n") ? cmd.slice(0, -1) : cmd;
          await writeCommandToTerminal(cleaned, false, true, controller.signal);
          addToHistory(cmd.trim());
        },
        async (lines) => {
          if (!sessionId) return "No terminal session";
          // Try xterm.js screen buffer first (gives clean TUI output)
          const screenContent = readScreenBuffer(sessionId, lines);
          if (screenContent) return screenContent;
          // Fall back to raw PTY history via IPC
          try {
            const result = await window.electron.ipcRenderer.invoke(IPC.TERMINAL_READ_HISTORY, {
              sessionId,
              lines,
            });
            return result || "(No output yet)";
          } catch (err: any) {
            console.error("readTerminal IPC failed:", err);
            return `(Read terminal error: ${err.message})`;
          }
        },
        (step, output, payload) => {
          if (controller.signal.aborted) return;
          const THROTTLE_MS = 100; // Max ~10 updates/sec for streaming

          // Streaming steps: buffer and throttle to reduce re-renders
          if (step === "streaming_thinking" || step === "streaming_response") {
            const buf = streamBufferRef.current;
            buf.output = output;
            buf.step = step;

            const now = Date.now();
            const elapsed = now - buf.lastFlush;
            if (elapsed >= THROTTLE_MS) {
              flushStreamBuffer();
            } else if (!buf.timer) {
              buf.timer = setTimeout(flushStreamBuffer, THROTTLE_MS - elapsed);
            }

            // isThinking transitions (bail-early in AgentContext deduplicates)
            if (step === "streaming_thinking") {
              setIsThinking(true);
            } else {
              setIsThinking(false);
            }
            return;
          }

          // Non-streaming step: flush any pending buffer first
          flushStreamBuffer();

          if (step === "thinking_complete") {
            // Bounded to the current run — see finalizeThinking.
            setAgentThread((prev) => finalizeThinking(prev, output));
            setIsThinking(false);
          } else if (step === "retract_thought") {
            // Parse failed — remove the thought that was just emitted so it doesn't
            // accumulate in the overlay during silent retries.
            setAgentThread((prev) => retractThought(prev));
            setIsThinking(false);
          } else if (step === "thinking_done") {
            // No thinking content produced — remove placeholder thinking entry and clear state
            setAgentThread((prev) => {
              // The final content chunk can follow the empty placeholder.
              let lastIdx = prev.length - 1;
              while (lastIdx >= 0 && prev[lastIdx].step === "streaming") lastIdx--;
              if (lastIdx >= 0 && prev[lastIdx].step === "thinking") {
                const updated = [...prev];
                updated.splice(lastIdx, 1);
                return updated;
              }
              return prev;
            });
            setIsThinking(false);
          } else if (step === "clear_streaming") {
            // Remove leftover streaming entries (e.g. from guard-rejected responses)
            setAgentThread((prev) => {
              const hasStreaming = prev.some(s => s.step === "streaming");
              return hasStreaming ? prev.filter(s => s.step !== "streaming") : prev;
            });
          } else if (step === "thinking") {
            // Show thinking indicator and add thinking entry to thread immediately
            // so the thinking container appears before streaming_thinking flushes
            setIsThinking(true);
            setAgentThread((prev) => {
              // Avoid duplicate — streaming_thinking may have already added one
              const lastIdx = prev.length - 1;
              if (lastIdx >= 0 && prev[lastIdx].step === "thinking") return prev;
              return [...prev, { step: "thinking", output }];
            });
          } else {
            // Plan: replace streaming entry with structured plan step
            if (step === "plan") {
              setAgentThread((prev) => {
                const cleaned = prev.filter(s => s.step !== "streaming");
                return [...cleaned, { step: "plan", output: "", payload }];
              });
              return;
            }

            // Real step arrived — clean all streaming entries, then update
            setAgentThread((prev) => {
              const cleaned = prev.filter(s => s.step !== "streaming");

              // Looking at the terminal again updates the look before it, unless something happened in between
              if (step === "read_terminal") {
                for (let j = cleaned.length - 1; j >= 0; j--) {
                  if (cleaned[j].step === "read_terminal") {
                    cleaned[j] = { step, output, payload };
                    return cleaned;
                  }
                  if (cleaned[j].step !== "thought" && cleaned[j].step !== "thinking") break;
                }
                return [...cleaned, { step, output, payload }];
              }

              // "executed"/"failed" → transform the preceding "executing" entry in-place
              if (step === "executed" || step === "failed") {
                for (let j = cleaned.length - 1; j >= 0; j--) {
                  if (cleaned[j].step === "executing") {
                    cleaned[j] = { step, output, payload };
                    return stampTimes(prev, cleaned);
                  }
                }
              }

              return stampTimes(prev, [...cleaned, { step, output, payload }]);
            });
            setIsThinking(false);
          }
        },
        session?.aiConfig,
        controller.signal,
        thinkingEnabled && modelSupportsThinking,
        currentContinuation || undefined,
        images,
        {
          isSSH: !!session?.sshProfileId,
          sessionId,
          rawUserTask: prompt,
          isAlternateBuffer: () => isAlternateBuffer(sessionId),
          // Full, untruncated thread so read_history can recall anything the
          // budget-limited context block above had to leave out.
          conversation: (session?.interactions || [])
            .filter((i) => typeof i.content === "string")
            .map((i) => ({ role: i.role, content: i.content as string })),
        },
        (description: string) => requestPermission(description, "file"),
      );

      controller.signal.throwIfAborted();
      // Flush any remaining streaming buffer before processing final answer
      flushStreamBuffer();

      // Save continuation for question follow-ups
      if (finalAnswer.continuation) {
        continuationRef.current = finalAnswer.continuation;
      }

      // Ensure successful completion clears active state
      setIsAgentRunning(false);
      window.dispatchEvent(new CustomEvent("tron:agent-activity", { detail: { sessionId, running: false } }));

      // Update Agent Thread with Final Status — atomic: transform streaming in-place + add final step
      const finalStep =
        finalAnswer.type === "question"
          ? "question"
          : finalAnswer.success
            ? "done"
            : "failed";
      const finalOutput =
        finalAnswer.message ||
        (finalAnswer.success ? "Task Completed" : "Task Failed");

      setAgentThread((prev) => {
        // Remove leftover streaming entries and convert unfinished "thinking"
        // steps to "thought" so the fade animation triggers in AgentOverlay.
        const cleaned = prev
          .filter(s => s.step !== "streaming" && s.step !== "streaming_response")
          .map(s => s.step === "thinking" ? { ...s, step: "thought" as const } : s);
        return [...cleaned, { step: finalStep, output: finalOutput, payload: finalAnswer.payload }];
      });

      // Persist Agent Conclusion to Session State (Invisible Context)
      if (sessionId && finalAnswer.message) {
        addInteraction(sessionId, {
          role: "agent",
          content: finalAnswer.message,
          timestamp: Date.now(),
        });
      }

      // Generate smart tab title now that the model is free
      // Re-check isTabTitleLocked() here (not just shouldGenerateTitle from start)
      // in case user manually renamed the tab during the agent run
      if (shouldGenerateTitle && !isTabTitleLocked(sessionId)) {
        const titleContext = finalAnswer.message
          ? `${prompt}\n[AGENT RESPONSE]: ${finalAnswer.message.slice(0, 200)}`
          : prompt;
        aiService.generateTabTitle(titleContext, sessionRef.current?.aiConfig).then((t) => {
          if (t && !isTabTitleLocked(sessionId)) {
            renameTab(sessionId, t);
            lockTabTitle(sessionId);
          }
        });
      }
    } catch (error: any) {
      if (controller.signal.aborted) return true;
      // Clear streaming buffer (don't flush stale data on error/abort)
      clearStreamBuffer();
      // Only treat as abort if the controller was explicitly aborted by stopAgent()
      const isAbort = controller.signal.aborted;
      if (!isAbort) {
        // Only add error for non-abort failures.
        // Abort is handled by stopAgent() which already adds a "stopped" step.
        console.error(error);
        setAgentThread((prev) => [
          ...prev
            .filter(s => s.step !== "streaming" && s.step !== "streaming_response")
            .map(s => s.step === "thinking" ? { ...s, step: "thought" as const } : s),
          { step: "error", output: `Error: ${error.message}` },
        ]);
        setIsAgentRunning(false);
        window.dispatchEvent(new CustomEvent("tron:agent-activity", { detail: { sessionId, running: false } }));
      }
      // For aborts, stopAgent() already set isAgentRunning=false and added the stopped step
    } finally {
      if (!controller.signal.aborted) setIsThinking(false);
    }
    return true;
  };

  const handlePermission = (choice: "allow" | "always" | "deny") => {
    if (!permissionResolve) return;
    if (choice !== "deny") setAgentThread(restartClock);
    if (choice === "always") {
      // Update the ref synchronously: resolving resumes the agent loop on a
      // microtask, BEFORE React re-renders and the effect syncs the ref — the
      // next command would otherwise still see always-allow off and prompt.
      alwaysAllowRef.current = true;
      setAlwaysAllowSession(true);
      permissionResolve(true);
    } else if (choice === "allow") {
      permissionResolve(true);
    } else {
      permissionResolve(false);
    }
  };

  return {
    // Agent state (re-exported from useAgent for convenience)
    agentThread,
    isAgentRunning,
    isThinking,
    pendingCommand,
    isOverlayVisible,
    setIsOverlayVisible,
    alwaysAllowSession,
    setAlwaysAllowSession,
    thinkingEnabled,
    setThinkingEnabled,
    // True when agent returned ask_question and is waiting for user's answer
    clearContinuation: () => { continuationRef.current = null; },
    awaitingAnswer: !!continuationRef.current,
    // Model info
    modelCapabilities,
    // Actions
    handleCommand,
    handleCommandInOverlay,
    handleAgentRun,
    handlePermission,
  };
}
