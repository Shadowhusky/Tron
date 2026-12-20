import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUp,
  ArrowUpRight,
  Bot,
  Copy,
  ChevronDown,
  ClipboardList,
  Command,
  CornerDownLeft,
  GitPullRequest,
  History,
  ListPlus,
  MessageSquare,
  Plus,
  Sparkles,
  Square,
  Terminal,
  TextSelect,
  X,
  CircleAlert,
} from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import { ModelPicker } from "../../../components/layout/ModelPicker";
import { useAgent } from "../../../contexts/AgentContext";
import { useLayout } from "../../../contexts/LayoutContext";
import { aiService } from "../../../services/ai";
import { isCliAgentProvider } from "../../../services/ai/cliAgent/providers";
import {
  getRecentCompletedBlocks,
  subscribeBlocks,
} from "../../../services/blocks";
import {
  getTerminalSelection,
  readViewportText,
} from "../../../services/terminalBuffer";
import { writeClipboardText } from "../../../utils/clipboard";
import { useDisplayCwd } from "../../../hooks/useDisplayCwd";
import { useAllConfiguredModels } from "../../../hooks/useModels";
import { PixelBot } from "./PixelBot";
import {
  commandSnapshot,
  shellSnippet,
  snapshot,
  starterPrompts,
  type AssistantMode,
  type Attachment,
  type Starter,
} from "../assistant";

type Props = {
  sessionId: string;
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  onClear: () => void;
  onInsert?: (text: string) => void;
  onSubmit: (
    prompt: string,
    mode: AssistantMode,
    attachment: Attachment | null,
  ) => Promise<boolean>;
  onSteer: (text: string) => void;
  awaitingAnswer: boolean;
  children: ReactNode;
};

const modes = [
  {
    id: "agent",
    icon: Bot,
    label: "Agent",
    description: "Use tools in this session",
  },
  {
    id: "ask",
    icon: MessageSquare,
    label: "Ask",
    description: "Answer without tools",
  },
  {
    id: "plan",
    icon: ClipboardList,
    label: "Plan",
    description: "Draft steps without tools",
  },
] as const;

function Popup({
  trigger,
  children,
  label,
  className = "tool-icon",
}: {
  trigger: ReactNode;
  children: ReactNode;
  label: string;
  className?: string;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger className={className} title={label} aria-label={label}>
        {trigger}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="dock-menu tron-pop"
          sideOffset={7}
          collisionPadding={10}
          align="start"
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function AgentDock({
  sessionId,
  open,
  onOpen,
  onClose,
  onClear,
  onInsert,
  onSubmit,
  onSteer,
  awaitingAnswer,
  children,
}: Props) {
  const { sessions, openSettingsTab } = useLayout();
  const { agentThread, isAgentRunning, stopAgent, pendingCommand } =
    useAgent(sessionId);
  const session = sessions.get(sessionId);
  const cwd = useDisplayCwd(session);
  const { data: models = [], isFetching } = useAllConfiguredModels();
  const config = session?.aiConfig ?? aiService.getConfig();
  const cli = isCliAgentProvider(config.provider);
  const [draft, setDraft] = useState("");
  const [mode, setMode] = useState<AssistantMode>("agent");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [includePath, setIncludePath] = useState(true);
  const [archive, setArchive] = useState<string[]>([]);
  const [lastBlock, setLastBlock] = useState(
    () => getRecentCompletedBlocks(sessionId, 1)[0],
  );
  const [notice, setNotice] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const effectiveMode = awaitingAnswer ? "agent" : mode;
  const latest = agentThread.at(-1);
  const empty = !agentThread.length && !isAgentRunning;
  const turns = agentThread.filter((s) => s.step === "separator");
  const runningMode = turns.at(-1)?.payload?.mode ?? "agent";
  const prompts = turns
    .map((s) => s.output.split("\n---images---\n")[0])
    .reverse();
  const history = [...new Set([...prompts, ...archive])]
    .filter(Boolean)
    .slice(0, 20);
  const code = latest?.step === "done" ? shellSnippet(latest.output) : "";
  const plan = latest?.step === "done" && latest.payload?.mode === "plan";
  const failed = lastBlock && lastBlock.exitCode > 0;
  const focus = () => requestAnimationFrame(() => input.current?.focus());

  useEffect(
    () =>
      subscribeBlocks((id) => {
        if (id === sessionId) setLastBlock(getRecentCompletedBlocks(id, 1)[0]);
      }),
    [sessionId],
  );

  function attach(data: Attachment | null) {
    setAttachment(data);
    setNotice(
      data
        ? ""
        : "No output to attach yet. Run a command or select some text first.",
    );
    focus();
  }

  function start(action: Starter, selection?: string) {
    const preset = starterPrompts[action];
    const text = selection || getTerminalSelection(sessionId);
    setNotice("");
    setDraft(preset.prompt);
    setMode(preset.mode);
    if (action === "explain" || action === "diagnose") {
      attach(
        snapshot("Selection", text) ||
          (lastBlock && commandSnapshot(lastBlock)) ||
          snapshot("Screen", readViewportText(sessionId)),
      );
    } else {
      setAttachment(null);
    }
    focus();
  }

  useEffect(() => {
    const handle = (event: Event) => {
      const {
        sessionId: target,
        action,
        selection,
      } = (event as CustomEvent).detail;
      if (sessionId !== target) return;
      onOpen();
      start(action, selection);
    };
    window.addEventListener("tron:assist", handle);
    return () => window.removeEventListener("tron:assist", handle);
  });

  if (!open) return null;

  function send(steer = false) {
    const text = draft.trim();
    if (!text || pendingCommand) return;
    if (cli && effectiveMode !== "agent") return;
    if (!models.length && !cli) {
      if (isFetching) setNotice("Checking available models…");
      else openSettingsTab("ai");
      return;
    }
    const context =
      attachment ??
      (effectiveMode !== "agent" && includePath && session?.cwd
        ? { label: "Directory", text: session.cwd }
        : null);
    if (
      steer &&
      isAgentRunning &&
      !attachment &&
      effectiveMode === "agent" &&
      runningMode === "agent"
    ) {
      onSteer(text);
    } else {
      void onSubmit(text, effectiveMode, context).then((accepted) => {
        if (!accepted) {
          setDraft((prev) => prev || text);
          setAttachment((prev) => prev ?? attachment);
          setNotice(
            "Could not start this turn. Check the selected mode and try again.",
          );
        }
      });
    }
    setDraft("");
    setNotice("");
    setAttachment(null);
    focus();
  }

  const starters = [
    {
      title: failed ? "Diagnose failed command" : "Explain terminal output",
      icon: failed ? CircleAlert : Terminal,
      action: failed ? "diagnose" : "explain",
    },
    { title: "Review my changes", icon: GitPullRequest, action: "review" },
    { title: "Generate a command", icon: Sparkles, action: "generate" },
  ] as const;

  function freshChat() {
    setArchive(history);
    setDraft("");
    setAttachment(null);
    setNotice("");
    setMode("agent");
    setIncludePath(true);
    onClear();
    focus();
  }

  return (
    <aside
      className="agent-dock"
      aria-label="Tron Agent"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented && !pendingCommand)
          onClose();
        if (
          e.target === input.current &&
          (e.key === "Enter" || e.key === "Tab")
        )
          e.stopPropagation();
      }}
    >
      <header>
        <Sparkles size={19} className="agent-mark" />
        <h2>Tron Agent</h2>
        <Popup trigger={<History />} label="Prompt history">
          <strong>Recent prompts</strong>
          {!history.length && (
            <p>Your prompts for this session will appear here.</p>
          )}
          {history.map((text) => (
            <Popover.Close
              key={text}
              onClick={() => {
                setDraft(text);
                setNotice("");
                focus();
              }}
            >
              <History size={15} />
              <span className="truncate">{text}</span>
            </Popover.Close>
          ))}
        </Popup>
        {empty || isAgentRunning ? (
          <button
            className="tool-icon"
            title="New conversation"
            disabled={isAgentRunning}
            onClick={freshChat}
          >
            <Plus />
          </button>
        ) : (
          <Popup trigger={<Plus />} label="New conversation">
            <strong>Start a new conversation?</strong>
            <p>
              This clears the thread and keeps your shell running. Recent
              prompts stay in history for this session.
            </p>
            <Popover.Close onClick={freshChat}>
              <Plus size={16} />
              Start new conversation
            </Popover.Close>
          </Popup>
        )}
        <button
          className="tool-icon"
          data-testid="agent-minimize"
          title="Close agent"
          onClick={onClose}
        >
          <X />
        </button>
      </header>
      {empty ? (
        <div className="agent-start">
          <PixelBot />
          <h3>How can I help?</h3>
          <div className="agent-starters">
            {starters.map(({ title, icon: Icon, action }) => (
              <button type="button" onClick={() => start(action)} key={title}>
                <Icon size={17} />
                <span>{title}</span>
                <ArrowUpRight size={16} />
              </button>
            ))}
          </div>
        </div>
      ) : (
        children
      )}

      {!isAgentRunning && (plan || code) && (
        <div className="dock-handoff">
          {plan && (
            <button
              onClick={() => {
                setMode("agent");
                setDraft("Implement the proposed plan and verify the result.");
                attach(snapshot("Plan", latest.output));
              }}
            >
              <Bot size={14} />
              Use plan in Agent
            </button>
          )}
          {code &&
            (onInsert ? (
              <button onClick={() => onInsert(code)}>
                <CornerDownLeft size={14} />
                Insert in input
              </button>
            ) : (
              <button
                onClick={() => {
                  writeClipboardText(code);
                  setNotice("Command copied");
                }}
              >
                <Copy size={14} />
                Copy command
              </button>
            ))}
        </div>
      )}
      {cli && effectiveMode !== "agent" && (
        <div className="dock-notice" role="status">
          Choose an API model for {effectiveMode === "plan" ? "Plan" : "Ask"},
          or switch to Agent to allow tools.
        </div>
      )}
      {notice && (
        <div className="dock-notice" role="status">
          {notice}
        </div>
      )}
      <div className="agent-composer">
        <div className="dock-attachments">
          {attachment ? (
            <div className="dock-chip">
              <Popup
                trigger={
                  <>
                    <Terminal size={14} />
                    {attachment.label}
                  </>
                }
                label="Preview attachment"
                className="chip-preview"
              >
                <strong>{attachment.label}</strong>
                <pre>{attachment.text}</pre>
              </Popup>
              <button
                title="Remove attachment"
                onClick={() => setAttachment(null)}
              >
                <X size={13} />
              </button>
            </div>
          ) : (
            (effectiveMode === "agent" || includePath) && (
              <div
                className="dock-chip"
                title={
                  effectiveMode === "agent"
                    ? "Agent works in this terminal session"
                    : "Working directory included with this question"
                }
              >
                <Terminal size={14} />
                <span className="truncate">{cwd}</span>
                {effectiveMode !== "agent" && (
                  <button
                    title="Exclude directory"
                    onClick={() => setIncludePath(false)}
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
            )
          )}
        </div>
        <textarea
          ref={input}
          rows={2}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setNotice("");
          }}
          aria-label="Ask Tron"
          placeholder={
            awaitingAnswer
              ? "Reply to Tron…"
              : isAgentRunning
                ? "Queue a follow-up…"
                : effectiveMode === "plan"
                  ? "Describe what to plan…"
                  : "Ask Tron anything…"
          }
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
              return;
            e.preventDefault();
            send(e.altKey);
          }}
        />
        <footer>
          <Popup
            trigger={<Plus />}
            label="Attach terminal context"
            className="tool-icon attach-button"
          >
            <strong>Attach to this prompt</strong>
            <Popover.Close
              onClick={() =>
                attach(snapshot("Selection", getTerminalSelection(sessionId)))
              }
            >
              <TextSelect size={15} />
              Selected text
            </Popover.Close>
            <Popover.Close
              onClick={() =>
                attach(snapshot("Screen", readViewportText(sessionId)))
              }
            >
              <Terminal size={15} />
              Visible output
            </Popover.Close>
            {lastBlock && (
              <Popover.Close onClick={() => attach(commandSnapshot(lastBlock))}>
                <Command size={15} />
                Last command &amp; output
              </Popover.Close>
            )}
            {effectiveMode !== "agent" && (
              <Popover.Close
                onClick={() => {
                  setAttachment(null);
                  setIncludePath(true);
                }}
              >
                <Terminal size={15} />
                Working directory
              </Popover.Close>
            )}
          </Popup>
          <ModelPicker sessionId={sessionId} />
          <Popup
            trigger={
              <>
                {modes.find((m) => m.id === effectiveMode)?.label}
                <ChevronDown size={12} />
              </>
            }
            label="Assistant mode"
            className="dock-mode"
          >
            {modes.map(({ id, label, icon: Icon, description }) => (
              <Popover.Close
                key={id}
                aria-pressed={effectiveMode === id}
                disabled={id !== "agent" && (cli || awaitingAnswer)}
                onClick={() => {
                  setMode(id);
                  focus();
                }}
              >
                <Icon size={17} />
                <span>
                  {label}
                  <small>{description}</small>
                </span>
              </Popover.Close>
            ))}
            {cli && <p>Choose an API model for Ask or Plan.</p>}
            {awaitingAnswer && <p>Reply to the pending question first.</p>}
          </Popup>
          {isAgentRunning && (
            <button
              className="tool-icon stop-turn"
              title="Stop agent"
              onClick={stopAgent}
            >
              <Square fill="currentColor" size={13} />
            </button>
          )}
          <button
            className="dock-send"
            title={isAgentRunning ? "Queue message" : "Send message"}
            disabled={
              !draft.trim() ||
              !!pendingCommand ||
              (cli && effectiveMode !== "agent")
            }
            onClick={() => send()}
          >
            {isAgentRunning ? (
              <ListPlus size={17} />
            ) : (
              <ArrowUp size={19} strokeWidth={2.4} />
            )}
          </button>
        </footer>
      </div>
    </aside>
  );
}
