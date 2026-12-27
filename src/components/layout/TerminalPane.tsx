import { memo, Suspense, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { motion, useMotionValue, useMotionValueEvent, useTransform } from "framer-motion";
import { flushSync } from "react-dom";
import { ArrowDown, ArrowUp, PanelBottom, PanelRight } from "lucide-react";
import { useAgent } from "../../contexts/AgentContext";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines } from "../../contexts/MachineContext";
import { commandSnapshot, snapshot, starterPrompts, type Starter } from "../../features/agent/assistant";
import { WhoseThread } from "../../features/agent/components/WhoseThread";
import { useWhose } from "../../features/agent/useWhose";
import { useWordsFirst } from "../../features/agent/useWordsFirst";
import { describeApproval } from "../../features/box/approval";
import { ChangeCount } from "../../features/changes/components/ChangeCount";
import { PageChip } from "../../features/pages/PageChip";
import { turn, useRows } from "../../features/changes/requests";
import { useChangesSheet } from "../../features/changes/useChangesSheet";
import { Box, type AskOptions, type BoxHandle } from "../../features/box/Box";
import type { Answer } from "../../features/box/Decision";
import type { QueueItem } from "../../features/box/Queue";
import { rescanPrograms, scanPrograms } from "../../features/box/programs";
import { tellAgent } from "../../features/box/toAgent";
import { configFor } from "../../features/box/useSessionContext";
import { answerAsk, useAsk } from "../../features/command/asks";
import { commandAt, goToCommand, outputOf } from "../../features/terminal/commandLines";
import Terminal from "../../features/terminal/components/Terminal";
import { KeepWhich } from "../../features/two/KeepWhich";
import { isDone } from "../../features/two/tries";
import { TwoCards } from "../../features/two/TwoCards";
import { ChecksCard, type Fixer } from "../../features/checks/ChecksCard";
import { useFailedHere } from "../../features/checks/useChecks";
import { useTwo } from "../../features/two/useTwo";
import { useAgentRunner } from "../../hooks/useAgentRunner";
import { useBoxPlace } from "../../hooks/useBoxPlace";
import { useFileDrop } from "../../hooks/useFileDrop";
import { useHandler } from "../../hooks/useHandler";
import { formatHotkey, matchesHotkey, useHotkey } from "../../hooks/useHotkey";
import { useLongPress } from "../../hooks/useLongPress";
import { usePaneKeys } from "../../hooks/usePaneKeys";
import { usePromptQueue, useQueueInApp } from "../../hooks/usePromptQueue";
import { useSessionNaming } from "../../hooks/useSessionNaming";
import { useSlow } from "../../hooks/useSlow";
import { useSharedConversation } from "../../hooks/useSharedConversation";
import { useCovered, useFitNow, useLift, useOneResize, useThreadWidth } from "../../hooks/useSheets";
import { useSwipe } from "../../hooks/useSwipe";
import { aiService, isProviderUsable } from "../../services/ai";
import { getRecentCompletedBlocks, type Block } from "../../services/blocks";
import { keepFixing } from "../../services/checks";
import { actInApp } from "../../services/conversations";
import { setFocusedSession } from "../../services/panelFocus";
import { useNotKept } from "../../services/notKept";
import { checkRemoteConnection } from "../../services/remote-bridge";
import { getTerminalSelection, readViewportText } from "../../services/terminalBuffer";
import { useTerminalLink } from "../../services/terminalLink";
import { reconnectNow } from "../../services/ws-bridge";
import { asCommand } from "../../utils/commandText";
import type { Conversation } from "../../utils/conversation";
import { isOverSsh, LOCAL_MACHINE } from "../../utils/machines";
import type { SheetLayout } from "../../utils/paneLayout";
import { atShell } from "../../utils/droppedFiles";
import { onDemand } from "../ui/onDemand";
import { isElectronApp, isTouchDevice, isWindowsPath } from "../../utils/platform";
import { Divider } from "../ui/Divider";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import type { MenuPoint } from "../ui/Menu";
import { BoxSign } from "../ui/BoxSign";
import { Trouble } from "../ui/Trouble";
import { DisconnectedBanner } from "./DisconnectedBanner";

import { PaneHead } from "./PaneHead";
import { PaneMenu } from "./PaneMenu";
import { PaneLinks, PanePlace } from "./PanePlace";
import { NoShell } from "./NoShell";
import { PaneState } from "./PaneState";
import { writeClipboardText } from "../../utils/clipboard";
import { sayError } from "../../utils/sayError";

const ConnectPage = onDemand(() => import("../../features/connect/ConnectPage").then((m) => ({ default: m.ConnectPage })));
const CompareTwo = onDemand(() => import("../../features/two/CompareTwo").then((m) => ({ default: m.CompareTwo })));
const ChangesSheet = onDemand(() => import("../../features/changes/components/ChangesSheet").then((m) => ({ default: m.ChangesSheet })));

const CHANGES_FOLDER = /^\s*(?:(?:cd|pushd|popd|z|j)\s|cd\s*$)/i;
/** The box at rest, with two rows and with one. */
const REST = isTouchDevice() ? { full: 98, short: 60 } : { full: 92, short: 54 };
const GAP = 8;
/** A connection that was only interrupted is back before that. */
const NO_ANSWER_MS = 20_000;

interface TerminalPaneProps {
  sessionId: string;
  layout: SheetLayout;
  /** Only room for a box with one row. */
  short: boolean;
  /** Reaches the bottom of the window, so the terminal can stay put behind a keyboard. */
  tall: boolean;
  /** The keyboard leaves little of it. The head goes, and the box has one row. The terminal keeps its size and shows more of itself. */
  tight: boolean;
}

function ConnectPane({ sessionId }: { sessionId: string }) {
  const { createSSHTab, createRemoteTab, focusSession } = useLayout();
  return (
    <div className="pane" onPointerDown={() => focusSession(sessionId)}>
      <Suspense fallback={null}>
        <ConnectPage onSsh={createSSHTab} onRemote={createRemoteTab} />
      </Suspense>
    </div>
  );
}

function SessionPane({ sessionId, layout, short, tall, tight }: TerminalPaneProps) {
  const layoutState = useLayout();
  const { activeSessionId, sessions, serverDisconnected, focusSession, markSessionDirty, clearInteractions, refreshCwd, updateSessionConfig } = layoutState;
  const { hotkeys, config: settings } = useConfig();
  const { machineOf } = useMachines();
  const session = sessions.get(sessionId);
  const active = sessionId === activeSessionId;
  const agent = useAgent(sessionId);
  const runner = useAgentRunner(sessionId, session);
  const { isAgentRunning: working, isOverlayVisible: open, setIsOverlayVisible: setOpen, pendingCommand, abilities } = runner;
  const online = useTerminalLink(sessionId) && !session?.disconnected && !serverDisconnected;
  const machine = machineOf(sessionId);
  const { name: machineName, kind } = machine;
  const shell = useMemo(() => atShell(sessionId, { name: machineName, kind }), [sessionId, machineName, kind]);
  const away = machine.key === LOCAL_MACHINE ? null : machine.name;
  const single = layout === "single";

  const own = useMemo(
    () => (pendingCommand ? describeApproval(pendingCommand, agent.pendingKind ?? "command", away, session?.cwd, agent.pendingPlace) : null),
    [pendingCommand, agent.pendingKind, agent.pendingPlace, away, session?.cwd],
  );
  const wanted = useAsk(sessionId);
  const approval = own ?? wanted?.approval ?? null;
  const words = useWordsFirst(sessionId, { isInFront: active && single, open });
  const { theirs } = words;
  const whose = useWhose(agent.agentThread, theirs, working);
  /** The conversation with the agent in the terminal lies over that terminal, so the box is the place to write to it. */
  const reads = single && (words.isComing || (open && !!theirs && !whose.isOwn));
  const place = useBoxPlace(sessionId, { active, speaks: !!approval || working || runner.awaitingAnswer || reads });
  const { hidden, there } = place;
  const rest = short ? REST.short : REST.full;

  const root = useRef<HTMLDivElement>(null);
  const terminalSheet = useRef<HTMLElement>(null);
  const threadSheet = useRef<HTMLElement>(null);
  const box = useRef<BoxHandle>(null);
  const height = useMotionValue(rest);
  const { lifted, y } = useLift(root, tight);
  const covered = useCovered(root, terminalSheet, height, there, lifted, place.whole);
  const threadCovered = useCovered(root, threadSheet, height, there, lifted, place.whole);
  useFitNow(place.whole);
  useMotionValueEvent(threadCovered, "change", (px) => threadSheet.current?.style.setProperty("--grow", `${px}px`));
  const thread = useThreadWidth(root);
  useOneResize(single ? "single" : `${layout}${open}`);

  const at = useMotionValue(open ? 1 : 0);
  const hasWords = !!theirs?.steps.length;
  const choose = useHandler((next: boolean) => {
    setOpen(next);
    if (single && hasWords) words.choose(next);
  });
  const swipe = useSwipe(at, open, single, choose, words.isUnseen);
  /** The conversation covers the terminal, and nobody pulls at it. */
  const [covers, setCovers] = useState(open);
  useMotionValueEvent(at, "change", (v) => setCovers(v > .99));
  const showWords = useHandler(() => {
    setCovers(true);
    setOpen(true);
  });
  useEffect(() => {
    if (words.isLooking && hasWords) showWords();
  }, [words.isLooking, hasWords, showWords]);
  const toScreen = useHandler(() => single && setOpen(false));
  const terminalX = useTransform(at, (v) => (v ? `${-v * 100}%` : "0%"));
  const threadX = useTransform(at, (v) => (v === 1 ? "0%" : `${(1 - v) * 100}%`));

  const [scrolledUp, setScrolledUp] = useState(false);
  const [reading, setReading] = useState<Block | null>(null);
  const jumpY = useTransform(covered, (px) => -px);
  const [asked, setAsked] = useState<{ at: MenuPoint; selection: string; command: Block | null } | null>(null);
  const [selecting, setSelecting] = useState<string | null>(null);
  const offering = useRef(false);
  /** Something was selected before the right button came down, which selects the word under it. */
  const chosen = useRef(false);
  /** Gives the terminal the keys. A box that was only called goes, unless something stands in it. */
  const toTerminal = () => {
    if (place.called && !box.current?.isFilled()) place.dismiss();
    else if (!hidden) agent.setFocusTarget("terminal");
  };
  const toBox = () => {
    if (hidden) place.call();
    agent.setFocusTarget("input");
  };
  const onDown = (e: PointerEvent) => {
    offering.current = e.button === 2 || e.ctrlKey;
    chosen.current = !!getTerminalSelection(sessionId);
    if (!offering.current) toTerminal();
  };
  const offerMenu = (point: MenuPoint) =>
    setAsked({
      at: point,
      selection: getTerminalSelection(sessionId) || window.getSelection()?.toString() || "",
      command: chosen.current ? null : commandAt(sessionId, point.x, point.y),
    });
  const { press } = useLongPress(offerMenu);

  const run = useHandler((command: string) => {
    const line = asCommand(command);
    markSessionDirty(sessionId);
    // The terminal gets its size before the command starts in it.
    if (single && open) flushSync(() => setOpen(false));
    runner.handleCommand(line);
    if (CHANGES_FOLDER.test(line)) setTimeout(() => refreshCwd(sessionId), 500);
  });
  const ask = useHandler(async (prompt: string, { mode, images, attachment }: AskOptions) => {
    markSessionDirty(sessionId);
    if (isTouchDevice()) (document.activeElement as HTMLElement | null)?.blur();
    return runner.handleAgentRun(prompt, images, { mode, attachment });
  });
  const inApp = !!session?.inApp;
  /** The app was never told, so it is back where it was written. */
  const onLost = useHandler(({ content, images = [], mode, attachment }: Omit<QueueItem, "id">) => {
    box.current?.use(content, { mode, attachment });
    box.current?.giveBack("", images);
    window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message: "The computer does not answer. Your message is back in the box." } }));
  });
  const steer = useHandler((text: string) => {
    if (inApp) actInApp(sessionId, "steer", text).catch(() => onLost({ type: "agent", content: text }));
    else if (working) aiService.postSteeringMessage(sessionId, text);
    else void runner.handleAgentRun(text);
  });
  const queueInApp = useQueueInApp(sessionId, agent.mirror, onLost);
  const queueHere = usePromptQueue({
    sessionId,
    working,
    online,
    onRun: run,
    onAsk: ({ content, images, mode, attachment }) => runner.handleAgentRun(content, images, { mode, attachment }),
    onSteer: steer,
  });
  const queue = inApp ? queueInApp : queueHere;

  const say = (output: string) => {
    if (inApp) void actInApp(sessionId, "say", output).catch(() => {});
    else agent.setAgentThread((was) => [...was, { step: "system", output }]);
  };
  const clearInApp = () => void actInApp(sessionId, "clear").catch(() => {});
  const forget = () => {
    if (inApp) return clearInApp();
    runner.clearContinuation();
    agent.resetSession();
    clearInteractions(sessionId);
  };
  const startOver = useHandler(() => {
    if (inApp) return clearInApp();
    runner.clearContinuation();
    agent.setAgentThread([]);
    runner.setAlwaysAllowSession(false);
    clearInteractions(sessionId);
    agent.setScrollPosition(undefined);
  });
  const saveLog = async () => {
    setOpen(true);
    try {
      const saved = await window.electron!.ipcRenderer.saveSessionLog({
        sessionId,
        session: {
          id: sessionId,
          title: session?.title || "Terminal",
          cwd: session?.cwd,
          provider: session?.aiConfig?.provider,
          model: session?.aiConfig?.model,
        },
        interactions: session?.interactions ?? [],
        agentThread: agent.agentThread.map(({ step, output, payload }) => ({ step, output, payload: payload?.images ? { ...payload, images: `${payload.images.length} attached` } : payload })),
        contextSummary: session?.contextSummary,
      });
      if (!saved.success || !saved.filePath) return say(`The log could not be saved: ${saved.error || "unknown error"}`);
      const copied = await writeClipboardText(saved.filePath);
      say(`Session log saved: **${saved.logId}**\n\n${saved.filePath}${copied ? "\n\nPath copied to clipboard." : ""}`);
    } catch (e) {
      say(`The log could not be saved: ${sayError(e)}`);
    }
  };
  const clearScreen = () => window.dispatchEvent(new CustomEvent("tron:clearTerminal", { detail: { sessionId } }));
  const slash = useHandler((command: "clear" | "log") => {
    if (command === "log") return void saveLog();
    forget();
    clearScreen();
  });

  const show = useHandler((next: boolean) => {
    choose(next);
    if (!next) box.current?.focus();
  });
  const openThread = useHandler(() => setOpen(true));
  const closeThread = useHandler(() => show(false));
  const onUse = useHandler<Parameters<BoxHandle["use"]>, void>((text, more) => {
    toBox();
    box.current?.use(text, more);
  });
  const changes = useChangesSheet(sessionId, open, setOpen);
  const tell = useHandler((text: string) => {
    void tellAgent(sessionId, [], text, null);
    theirs?.onTold(text);
  });
  const focusBox = useHandler(toBox);
  const onAskAgain = useHandler((prompt: string, { mode = "agent", images = [], attachment = null }: Partial<AskOptions> = {}) => void ask(prompt, { mode, images, attachment }));
  const keys = usePaneKeys({
    sessionId, active, root, box, boxOff: hidden, working,
    asking: !!approval,
    covered: single && open,
    target: agent.focusTarget,
    onTarget: agent.setFocusTarget,
  });
  const onDraft = useHandler((text: string | undefined) => agent.setDraftInput(text));
  const onStop = useHandler(() => agent.stopAgent());
  const leaveBox = useHandler(() => place.called && place.dismiss());
  const putAway = useHandler(() => place.keep(false));
  const onAnswer = useHandler((answer: Answer) => (own ? runner.handlePermission(answer) : answerAsk(sessionId, answer)));

  const { provider, model } = aiService.configOf(session?.aiConfig);
  const { agentThread: conversation, isThinking: thinking, pendingKind, pendingPlace } = agent;
  const { awaitingAnswer: replying, alwaysAllowSession: always, thinkingEnabled: thinks } = runner;
  const { items: waiting, paused } = queue;
  const made = useRows(conversation);
  const now = useMemo<Conversation>(() => ({
    thread: conversation, running: working, thinking,
    pending: pendingCommand ? { command: pendingCommand, kind: pendingKind, place: pendingPlace } : null,
    replying, always, thinks, queue: waiting, paused, model: { provider, model }, abilities: abilities ?? null, open, made,
  }), [open, made, conversation, working, thinking, pendingCommand, pendingKind, pendingPlace, replying, always, thinks, waiting, paused, provider, model, abilities]);
  const two = useTwo(sessionId, session);
  const failed = useFailedHere(sessionId);
  const fixer = useRef<Fixer>(null);
  useSharedConversation(sessionId, session, now, {
    ask: ({ prompt, mode = "agent", images = [], attachment = null }) => {
      if (agent.isRunningNow()) queue.add({ type: "agent", content: prompt, images, mode, attachment });
      else void ask(prompt, { mode, images, attachment });
      return agent.isRunningNow();
    },
    answer: ({ answer, command }) => {
      if (command === pendingCommand) runner.handlePermission(answer);
    },
    stop: () => agent.stopAgent(true),
    steer, say,
    clear: startOver,
    think: runner.setThinkingEnabled,
    model: ({ provider, model }) => {
      const wanted = configFor({ provider, name: model }, settings.providerConfigs);
      if (!isProviderUsable(provider, wanted)) return false;
      updateSessionConfig(sessionId, wanted);
      return true;
    },
    add: queue.add,
    turn: ({ id, way }) => turn(sessionId, id, way),
    two: ({ request, images = [], attachment = null }) => two.letTwoTry(request, { images, attachment }),
    keep: ({ id, side }) => two.keep(id, side),
    queue: ({ does, id = null, content = "", ids = [] }) => {
      const { actions, items } = queue;
      if (does === "order") actions.reorder([...items].sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)));
      else if (does === "hold") actions.hold(id);
      else if (does === "resume" || does === "clear") actions[does]();
      else if (id) actions[does](id, content);
    },
  });
  const onActivity = useHandler(() => markSessionDirty(sessionId));
  const onFirstCommand = useSessionNaming(sessionId);

  useHotkey("goToBox", () => {
    if (!active) return;
    if (keys.inTerminal) toBox();
    else if (place.called) place.dismiss();
    else agent.setFocusTarget("terminal");
  }, [active, keys.inTerminal, place.called, hidden]);
  useHotkey("togglePanelChrome", () => active && place.keep(hidden), [active, hidden]);
  useHotkey("toggleOverlay", () => active && show(!open), [active, open]);
  useHotkey("clearTerminal", () => active && clearScreen(), [active, sessionId]);
  /** Which of the two sheets somebody used last. */
  const used = useRef("terminal");
  const noteUse = (e: { target: EventTarget }) => {
    used.current = (e.target as Element).closest<HTMLElement>("[data-sheet]")?.dataset.sheet ?? used.current;
  };
  /** Finds where somebody reads, or in the sheet that is asked for. On a phone one of them lies over the other. */
  const find = useHandler((place?: "terminal" | "thread", query?: string) => {
    const reads = open && !changes.shown && (single || used.current === "thread") ? "thread" : "terminal";
    const wanted = place ?? reads;
    if (wanted === "thread") {
      if (changes.shown) changes.toThread();
      setOpen(true);
    } else if (single) setOpen(false);
    window.dispatchEvent(new CustomEvent(wanted === "thread" ? "tron:threadSearch" : "tron:terminalSearch", { detail: { sessionId, query } }));
  });
  useHotkey("find", () => active && find(), [active, find]);
  useHotkey("clearAgent", () => active && forget(), [active, sessionId]);
  useHotkey("stopAgent", () => {
    if (active && working && !document.activeElement?.closest(".xterm")) agent.stopAgent();
  }, [active, working]);

  // The jump keys stay caret movement in every other field, and in a text of more than one line.
  const onKey = useHandler((e: KeyboardEvent) => {
    const dir = matchesHotkey(e, hotkeys.jumpPrevCommand) ? -1 : matchesHotkey(e, hotkeys.jumpNextCommand) ? 1 : 0;
    const field = e.target;
    if (!dir || !(field instanceof HTMLTextAreaElement) || !root.current?.contains(field)) return;
    if (!field.closest(".xterm") && field.value.includes("\n")) return;
    e.preventDefault();
    window.dispatchEvent(new CustomEvent("tron:jumpCommand", { detail: { sessionId, dir } }));
  });
  const onAssist = useHandler((action: Starter, selection?: string, command?: Block) => {
    const { prompt, mode } = starterPrompts[action];
    if (command) {
      const attachment = commandSnapshot(command) ?? snapshot("Output so far", `$ ${command.command}\n${outputOf(sessionId, command.id)}`);
      return onUse(prompt, { mode, attachment });
    }
    const last = getRecentCompletedBlocks(sessionId, 1)[0];
    const about = action === "explain" || action === "diagnose";
    const attachment = about
      ? (snapshot("Selected text", selection || getTerminalSelection(sessionId)) ?? (last && commandSnapshot(last)) ?? snapshot("Screen", readViewportText(sessionId)))
      : null;
    onUse(prompt, { mode, attachment });
  });
  const onEvent = useHandler((e: Event) => {
    const detail = (e as CustomEvent).detail ?? {};
    if (e.type === "tron:ask") return active && detail.prompt && onAskAgain(detail.prompt);
    if (e.type === "tron:toggleAgent") return active && show(!open);
    if (detail.sessionId !== sessionId) return;
    if (e.type === "tron:find") find(detail.place, detail.query);
    if (e.type === "tron:addToInput") onUse(detail.text);
    if (e.type === "tron:assist") onAssist(detail.action, detail.selection, detail.command);
    if (e.type === "tron:agentManuallyStopped") box.current?.giveBack(detail.prompt, detail.images);
    if (e.type === "tron:tell") void box.current?.tell(detail).then(detail.done);
  });
  useEffect(() => {
    const stop = new AbortController();
    const { signal } = stop;
    window.addEventListener("keydown", onKey, { signal });
    for (const event of ["tron:ask", "tron:toggleAgent", "tron:find", "tron:addToInput", "tron:assist", "tron:agentManuallyStopped", "tron:tell"]) window.addEventListener(event, onEvent, { signal });
    return () => stop.abort();
  }, [onEvent, onKey]);

  useEffect(scanPrograms, []);
  const worked = useRef(working);
  useEffect(() => {
    if (worked.current && !working) rescanPrograms();
    worked.current = working;
  }, [working]);

  // The terminal takes its own. Everything beside it belongs to the box.
  const files = useFileDrop((dropped) => {
    toBox();
    box.current?.add(dropped);
  }, ".terminal-area");

  const focusPane = () => {
    words.touch();
    setFocusedSession(sessionId);
    if (!active) focusSession(sessionId);
  };
  const onContextMenu = (e: MouseEvent) => {
    if (selecting !== null || (e.target as Element).closest("input, textarea:not(.xterm-helper-textarea)")) return;
    e.preventDefault();
    offerMenu({ x: e.clientX, y: e.clientY });
  };

  const silent = useSlow(!online, NO_ANSWER_MS);
  const notKept = useNotKept();
  const retry = () => (session?.remoteUrl ? void checkRemoteConnection(sessionId) : reconnectNow());
  /** How often somebody has sent something to a session that waits for its folder. It would run whenever that is back, so it stays in the box. */
  const [tries, setTries] = useState(0);
  const revive = () => {
    if (session?.noShell?.why === "away") {
      setTries((n) => n + 1);
      return false;
    }
    const isOver = session?.exited != null && online && !session.inApp;
    if (isOver) void layoutState.restartShell(sessionId);
    else if (session?.disconnected && !serverDisconnected) void layoutState.reconnectSession(sessionId);
    else retry();
    return isOver;
  };
  const trouble = session?.disconnected && !serverDisconnected ? (
    <DisconnectedBanner
      state={session.disconnected}
      label={machine.name}
      disconnectedCount={[...sessions.values()].filter((s) => s.disconnected).length}
      onReconnect={() => void layoutState.reconnectSession(sessionId)}
      onReconnectAll={layoutState.reconnectAll}
    />
  ) : session?.noShell && !serverDisconnected ? (
    <NoShell session={{ id: sessionId, noShell: session.noShell }} tries={tries} />
  ) : session?.isStarting && isElectronApp() ? (
    <PaneState busy>The shell takes long to start.</PaneState>
  ) : session?.exited != null && session.inApp && !serverDisconnected ? (
    <PaneState action={{ label: "Close", run: () => void layoutState.closePane(sessionId, true) }}>This session has ended.</PaneState>
  ) : session?.exited != null && !serverDisconnected ? (
    <PaneState action={{ label: "Start it again", run: () => layoutState.restartShell(sessionId) }}>
      The shell has ended{session.exited ? ` with code ${session.exited}` : ""}.
    </PaneState>
  ) : !online ? (
    <PaneState busy action={{ label: "Try now", run: retry }}>
      {silent ? "No answer. It may be asleep." : "Reconnecting. Your text is kept."}
    </PaneState>
  ) : notKept ? (
    <PaneState>{notKept}</PaneState>
  ) : null;

  return (
    <div
      ref={root}
      className="terminal-pane"
      data-line={machine.colour}
      data-layout={layout}
      data-open={open || undefined}
      data-tall={tall || undefined}
      data-short={short || undefined}
      data-lent={place.lent || undefined}
      style={{ "--foot": place.whole ? "0px" : `${rest + GAP}px`, ...(thread.width && { "--thread-width": `${thread.width}px` }) } as CSSProperties}
      {...files.target}
      onPointerDownCapture={focusPane}
      onFocusCapture={() => setFocusedSession(sessionId)}
    >
      <motion.div className="sheets" style={{ y }} inert={!!two.compared} onPointerDown={swipe} onPointerDownCapture={noteUse} onWheelCapture={noteUse} onFocusCapture={noteUse} onContextMenu={onContextMenu}>
        <PaneHead
          sessionId={sessionId}
          away={tight}
          detail={
            <>
              {reading && (
                <button type="button" className="pane-command" title={`${reading.command}\nGo to where it begins`} onClick={() => goToCommand(sessionId, reading.id)}>
                  <ArrowUp aria-hidden />
                  <code>{reading.command.split("\n")[0]}</code>
                </button>
              )}
              <PanePlace sessionId={sessionId} />
            </>
          }
        >
          <PageChip sessionId={sessionId} />
          {!isOverSsh(session) && <ChangeCount sessionId={sessionId} pressed={changes.shown} onPress={changes.toggle} />}
          <PaneLinks sessionId={sessionId} />
          {place.away && !reads && (
            <button
              type="button"
              className="icon-button"
              data-testid="call-box"
              aria-label="The box you type in"
              aria-pressed={!hidden}
              title={`${hidden ? "Bring the box" : "Put the box away"}${hotkeys.goToBox && ` (${formatHotkey(hotkeys.goToBox)})`}`}
              onClick={() => (hidden ? toBox() : place.dismiss())}
            >
              <BoxSign />
            </button>
          )}
          {(single || !open) && (
            <button
              type="button"
              className="icon-button"
              data-testid="toggle-agent"
              aria-label="Conversation"
              aria-pressed={open}
              title={`${open ? "Show the terminal" : "Show the conversation"} (${formatHotkey(hotkeys.toggleOverlay)})`}
              onClick={() => show(!open)}
            >
              {layout === "stack" ? <PanelBottom /> : <PanelRight />}
            </button>
          )}
        </PaneHead>

        <motion.section ref={terminalSheet} className="sheet" data-sheet="terminal" aria-label="Terminal" inert={single && open} style={{ x: single ? terminalX : 0 }}>
          {hidden && trouble}
          <div
            className="terminal-area"
            // A menu leaves the keys where they are, but xterm takes the focus at any press.
            onContextMenuCapture={() => setTimeout(() => (offering.current = false))}
            onFocus={(e) => !offering.current && !place.away && e.target.closest(".xterm") && agent.setFocusTarget("terminal")}
            onPointerDown={(e) => {
              onDown(e);
              press(e);
            }}
          >
            <Terminal
              sessionId={sessionId}
              covered={covered}
              isBehind={single && open && covers}
              opensWords={words.isComing}
              onActivity={onActivity}
              onFirstCommand={onFirstCommand}
              isActive={active}
              isAgentRunning={working}
              stopAgent={onStop}
              isReconnected={session?.reconnected}
              isStarting={session?.isStarting}
              isDisconnected={!!session?.disconnected}
              pendingHistory={session?.pendingHistory}
              onScrolledUpChange={setScrolledUp}
              onReading={setReading}
              selectionMode={selecting !== null}
              onWindows={!isOverSsh(session) && isWindowsPath(session?.cwd ?? "")}
              shell={shell}
            />
            {selecting !== null && (
              <div className="select-text">
                <pre>{selecting}</pre>
                <button type="button" className="button" data-kind="primary" onClick={() => setSelecting(null)}>Done</button>
              </div>
            )}
            {scrolledUp && selecting === null && (
              <motion.button
                type="button"
                className="jump"
                aria-label="Go to the newest line"
                title="Go to the newest line"
                style={{ y: jumpY }}
                onClick={() => window.dispatchEvent(new CustomEvent("tron:scrollTermToBottom", { detail: { sessionId } }))}
              >
                <ArrowDown />
              </motion.button>
            )}
          </div>
        </motion.section>

        {layout === "beside" && open && (
          <Divider axis="x" label="Resize the conversation" onStart={thread.start} onMove={thread.move} onEnd={thread.end} onReset={thread.reset} />
        )}
        <motion.section
          ref={threadSheet}
          className="sheet"
          data-sheet="thread"
          data-face={changes.face}
          aria-label={changes.face === "changes" ? "Changes" : "Conversation"}
          inert={!open}
          style={{ x: single ? threadX : 0 }}
        >
          <ErrorBoundary
            name="A conversation"
            fallback={(retry) => (
              <Trouble actions={[{ label: "Try again", run: retry }, { label: "New conversation", run: () => { startOver(); retry(); } }]}>
                The conversation could not be shown.
              </Trouble>
            )}
          >
            <WhoseThread
              sessionId={sessionId}
              theirs={theirs}
              isOwn={whose.isOwn}
              onChoose={whose.choose}
              onTell={tell}
              onUse={onUse}
              onAsk={onAskAgain}
              onNew={startOver}
              onClose={single ? undefined : closeThread}
              onShowTerminal={single ? toScreen : undefined}
            />
          </ErrorBoundary>
          {changes.face === "changes" && (
            <ErrorBoundary
              name="The changes"
              fallback={(retry) => (
                <Trouble actions={[{ label: "Try again", run: retry }, { label: "Close", run: changes.close }]}>The changes could not be shown.</Trouble>
              )}
            >
              <Suspense fallback={null}>
                <ChangesSheet sessionId={sessionId} live={changes.shown} onClose={changes.close} onMarked={focusBox} onUse={onUse} />
              </Suspense>
            </ErrorBoundary>
          )}
        </motion.section>
      </motion.div>
      {two.compared && (
        <ErrorBoundary name="The comparison" fallback={(retry) => <Trouble actions={[{ label: "Try again", run: retry }, { label: "Close", run: () => two.compare(false) }]}>The two could not be compared.</Trouble>}>
          <Suspense fallback={null}>
            <CompareTwo tries={two.compared} single={layout !== "beside"} covered={threadCovered} />
          </Suspense>
        </ErrorBoundary>
      )}

      <Box
        ref={box}
        sessionId={sessionId}
        height={height}
        there={there}
        hidden={hidden}
        short={short || tight}
        active={active}
        terminalFocused={keys.inTerminal && !reads}
        reads={reads}
        holds={theirs?.holds}
        draft={agent.draftInput}
        working={working}
        replying={runner.awaitingAnswer}
        online={online && session?.exited == null}
        onRevive={revive}
        trouble={trouble}
        abilities={abilities}
        offered={files.over}
        approval={approval}
        two={two.tries && <TwoCards sessionId={sessionId} tries={two.tries} />}
        asker={two.asker}
        verdict={two.compared && <KeepWhich sessionId={sessionId} tries={two.compared} active={active} onKeep={two.keep} onLater={() => two.compare(false)} />}
        checks={failed && <ChecksCard ref={fixer} sessionId={sessionId} followed={failed} />}
        next={isDone(two.tries) && !two.compared ? (two.tries.sides.length > 1 ? "Compare" : "Review") : failed && !two.tries ? "Fix" : undefined}
        canTwo={two.canTry}
        queue={queue}
        onDraft={onDraft}
        onFocus={keys.onBoxFocus}
        onRun={run}
        onAsk={ask}
        onSteer={steer}
        onStop={onStop}
        onSlash={slash}
        onAnswer={onAnswer}
        onLeave={leaveBox}
        onAway={putAway}
        onShowThread={openThread}
        onShowTerminal={toScreen}
        onTold={reads ? theirs?.onTold : undefined}
        onNew={startOver}
        onTwo={two.letTwoTry}
        onNext={() => (two.tries ? two.compare(true) : fixer.current?.fix())}
        onKeepFixing={failed && (() => void keepFixing(sessionId, true).catch(() => {}))}
      />
      <PaneMenu sessionId={sessionId} asked={asked} onClose={() => setAsked(null)} onSelectText={() => setSelecting(readViewportText(sessionId))} />
    </div>
  );
}

const TerminalPane = memo(function TerminalPane(props: TerminalPaneProps) {
  return props.sessionId.startsWith("ssh-connect") ? <ConnectPane sessionId={props.sessionId} /> : <SessionPane {...props} />;
});
export default TerminalPane;
