import { memo, useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { flushSync } from "react-dom";
import { motion, useMotionValueEvent, useTransform, type MotionValue } from "framer-motion";
import { hasCommandKey } from "../../constants/hotkeys";
import { useConfig } from "../../contexts/ConfigContext";
import { useHistory } from "../../contexts/HistoryContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines } from "../../contexts/MachineContext";
import { useHandler } from "../../hooks/useHandler";
import { matchesHotkey } from "../../hooks/useHotkey";
import { useAllConfiguredModels } from "../../hooks/useModels";
import { agentToRead } from "../../services/agentActivity";
import { useIsDrawn } from "../../services/drawn";
import { aiService, type Abilities } from "../../services/ai";
import { isCliAgentProvider } from "../../services/ai/cliAgent/providers";
import { shortName } from "../../services/ai/providerNames";
import { useLimits } from "../limits/useLimits";
import { useRunningCommand, type Block } from "../../services/blocks";
import { pressKeys, typeLine } from "../../services/keys";
import { readAgentTitle } from "../../services/programSays";
import { useAlternateBuffer, useWait } from "../../services/terminalBuffer";
import type { Told } from "../../services/tellSession";
import { useNotes } from "../changes/notes";
import type { Holds } from "../../../shared/transcript.cjs";
import type { AttachedImage } from "../../types";
import { isDefinitelyNaturalLanguage } from "../../utils/commandClassifier";
import { atShell } from "../../utils/droppedFiles";
import { isTouchDevice } from "../../utils/platform";
import { sayError } from "../../utils/sayError";
import { opensAgent, programIn } from "../terminal/waiting";
import { commandSnapshot, type AssistantMode, type Attachment } from "../agent/assistant";
import { AddMenu } from "./AddMenu";
import { askedFor } from "./agentWords";
import type { Approval } from "./approval";
import { Attachments } from "./Attachments";
import { BoxNote } from "./BoxNote";
import { Composer } from "./Composer";
import { ContextRing } from "./ContextRing";
import { AgentChoices } from "./AgentChoices";
import { Decision, useDecision, type Answer } from "./Decision";
import { atEnd, onFirstLine, onLastLine, replaceText, shellEditing } from "./editing";
import { whyRequest } from "./fix";
import { keepFocus, Key } from "./Key";
import { keyState, type Act, type KeyState, type Situation } from "./keyState";
import { ModelMenu } from "./ModelMenu";
import { longPaste } from "./pasted";
import { Queue, type QueueActions, type QueueItem } from "./Queue";
import { asksAboutIt, runnable } from "./readAs";
import { Secret } from "./Secret";
import { SuggestionList } from "./SuggestionList";
import { TerminalKeys } from "./TerminalKeys";
import { TheirContext } from "./TheirContext";
import type { Suggestion } from "./suggest";
import { copiesOf, tellAgent } from "./toAgent";
import { useAct } from "./useAct";
import { useAgentWords } from "./useAgentWords";
import { useBoxHeight } from "./useBoxHeight";
import { useDraft } from "./useDraft";
import { useImages } from "./useImages";
import { useLookup } from "./useLookup";
import { usePlaceholder } from "./usePlaceholder";
import { useWorks } from "./useWorks";
import { useRecall } from "./useRecall";
import { configFor } from "./useSessionContext";
import { useSuggestions } from "./useSuggestions";
import { whoSees } from "./whoSees";
import { Working } from "./Working";

const ORDER: (Act | null)[] = [null, "run", "agent", "ask", "plan", "suggest", "two"];
const CHIPS = 3;
const NO_MODEL = "Add a model to ask questions. Commands work without one.";
/** What an empty line passes on, as in any shell: stop, end of input, set aside, quit. */
const CONTROL: Record<string, string> = { c: "\x03", d: "\x04", z: "\x1a", "\\": "\x1c" };
const CLEAR = "\x0c";
const ESC = "\x1b";
/** What its shadow needs around it. */
const SHADOW = 40;

export interface AskOptions {
  mode: AssistantMode;
  images: AttachedImage[];
  attachment: Attachment | null;
}

export interface BoxHandle {
  /** Puts a text in the box to look at first, on a new line when there is one already. */
  use: (text: string, more?: { mode?: AssistantMode; attachment?: Attachment | null }) => void;
  /** Gives back what was sent, unless something else has been typed or added since. */
  giveBack: (text: string, images: AttachedImage[]) => void;
  /** Takes files that were dropped next to it. */
  add: (files: File[]) => void;
  focus: () => void;
  isFilled: () => boolean;
  /** Passes on what somebody has said elsewhere in Tron. False when it only lies in the box, because nobody can take it now. */
  tell: (what: Told) => Promise<boolean>;
}

export interface BoxQueue {
  items: QueueItem[];
  paused: boolean;
  actions: QueueActions;
  add: (item: Omit<QueueItem, "id">) => void;
  /** Takes out the newest one that is only text. */
  takeBack: () => string | undefined;
}

interface BoxProps {
  ref: Ref<BoxHandle>;
  sessionId: string;
  height: MotionValue<number>;
  /** How much of it is there, from 0 to 1. */
  there: MotionValue<number>;
  hidden: boolean;
  /** Only room for one row. */
  short: boolean;
  active: boolean;
  terminalFocused: boolean;
  /** The conversation with the agent in the terminal lies over it. */
  reads: boolean;
  /** How full the context of that agent is, once it has answered. */
  holds?: Holds;
  draft: string | undefined;
  /** The agent is busy. */
  working: boolean;
  /** The agent asked something and waits for the answer. */
  replying: boolean;
  online: boolean;
  /** Something is sent while nothing can take it: tries again to reach it. True when a new shell starts for it. */
  onRevive: () => boolean;
  /** What happened to the connection or the shell, with what to do about it. */
  trouble: ReactNode;
  /** What the model can do besides text. */
  abilities: Abilities | undefined;
  /** Files are held over it, or over what stands above. */
  offered: boolean;
  approval: Approval | null;
  /** Two agents that try the same for this session. */
  two?: ReactNode;
  /** The one of them that wants an answer. */
  asker?: { sessionId: string; whose: string };
  /** Which of the two is kept, in the place of everything else. */
  verdict?: ReactNode;
  /** Both are through. */
  /** Checks that have failed, for as long as nothing else is there to decide. */
  checks?: ReactNode;
  next?: Situation["next"];
  /** Two can try something here. */
  canTwo: boolean;
  queue: BoxQueue;
  onDraft: (text: string | undefined) => void;
  onFocus: () => void;
  onRun: (command: string) => void;
  onAsk: (prompt: string, options: AskOptions) => Promise<boolean>;
  onSteer: (text: string) => void;
  onStop: () => void;
  onSlash: (command: "clear" | "log") => void;
  onAnswer: (answer: Answer) => void;
  /** Nothing is left to step back from. */
  onLeave: () => void;
  /** Puts the box away for good. */
  onAway: () => void;
  onShowThread: () => void;
  /** The answer comes in the terminal, which something may lie over. */
  onShowTerminal: () => void;
  /** Something was sent to the agent in the terminal, whose conversation lies over it. */
  onTold?: (text: string, images?: AttachedImage[]) => void;
  onNew: () => void;
  /** Lets two agents try it, and gives back what was in the way. */
  onTwo: (request: string, along: Omit<Told, "text">) => Promise<string | null>;
  onNext: () => void;
  /** Hands on what fails from now on, until all is well. There while something has failed. */
  onKeepFixing?: () => void;
}

const together = (texts: Attachment[]): Attachment | null =>
  texts.length < 2 ? (texts[0] ?? null) : { label: texts.map((t) => t.label).join(", "), text: texts.map((t) => `${t.label}\n${t.text}`).join("\n\n") };

/** The one place to type. What is typed runs in the terminal or goes to the agent, and the key says which. */
export const Box = memo(function Box(props: BoxProps) {
  const { sessionId, height, there, hidden, short, active, terminalFocused, reads, holds, working, replying, online, trouble, abilities, offered, approval, queue, two, asker, verdict, checks, next, canTwo } = props;
  const { onRun, onAsk, onSteer, onStop, onSlash, onFocus } = props;
  const { hotkeys, config: settings } = useConfig();
  const { sessions, openSettingsTab, updateSessionConfig } = useLayout();
  const { addToHistory } = useHistory();
  const { machineOf, here: thisComputer } = useMachines();
  const models = useAllConfiguredModels();
  const fullScreen = useAlternateBuffer(sessionId);
  const wait = useWait(sessionId);
  const running = useRunningCommand(sessionId);
  const listId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const secretField = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  /** A line whose program is still looked for. What is sent meanwhile goes behind it. */
  const late = useRef<Promise<void> | null>(null);

  const [text, setText] = useDraft(props.draft, props.onDraft);
  const [choice, setChoice] = useState<Act | null>(null);
  const [texts, setTexts] = useState<Attachment[]>([]);
  const [secret, setSecret] = useState("");
  const [problem, setProblem] = useState("");
  const [missed, setMissed] = useState(0);
  const [choosingModel, setChoosingModel] = useState(false);
  /** A command found for a description: it runs as it is, and Esc brings the description back. */
  const [found, setFound] = useState<{ asked: string; about: string } | null>(null);
  const machine = machineOf(sessionId);
  const shell = atShell(sessionId, machine);
  const images = useImages(shell, (places) => (field.current ? replaceText(field.current, field.current.selectionStart, field.current.selectionEnd, places) : setText((now) => now + places)), setProblem);
  /** What was sent while a picture was still made ready. */
  /** Sent already, and waiting for its pictures, for a shell that starts, or for the terminal, which tells who gets it. */
  const held = useRef<{ forced?: Act; steer: boolean; starts?: boolean } | null>(null);
  const telling = useRef(false);
  const [copying, setCopying] = useState(false);
  const lookup = useLookup(sessionId, sessions.get(sessionId)?.aiConfig);
  const recall = useRecall();
  const notes = useNotes(sessionId);

  const config = sessions.get(sessionId)?.aiConfig;
  const asks = aiService.configOf(config);
  const lines = useSuggestions(sessionId, machine.key, text);
  const words = useAgentWords(sessionId, lines.offer);
  const managed = isCliAgentProvider(asks.provider);
  const touch = isTouchDevice();
  const searching = !!lines.search;
  const shown = lines.picked && !searching ? lines.picked.line : text;
  const pictured = images.shown.length > 0 || images.busy;
  const along = pictured || texts.length > 0;
  const filled = !!shown.trim() || pictured;

  /** A program has the terminal. What waits there for a command is a shell like any other. */
  const isDrawn = useIsDrawn(sessionId);
  /** The agent that runs there, as the app says, until the terminal is here to tell. */
  const readable = agentToRead(sessionId);
  const told = isDrawn ? null : readable;
  const taken = (running !== null || fullScreen || !!told) && wait !== "shell";
  const program = readable ?? programIn(running ?? "", wait) ?? "the program";
  /** What is sent now goes to an agent that runs in the terminal. */
  const toAgent = taken && !working && wait !== "secret" && !choice && (!!told || opensAgent(running ?? "") || !!readAgentTitle(sessionId));
  /** On a touch screen the box is the place to write to it, and wherever its conversation covers the terminal. */
  const talks = (touch || reads) && toAgent;
  /** The name of a command has begun. It is ended first, for nobody has seen yet what would be sent. */
  const isBegun = lines.isGiven && /^[^\s:_\-./]/.test(lines.ghost);
  const limit = useLimits().find(({ sessions }) => sessions.includes(sessionId));
  const isBare = toAgent && /^\s*[/$]\s*$/.test(text) && !lines.picked;
  const busy = useWorks(sessionId, talks && reads);
  const asked = (wait === "answer" || wait === "line") && !working;
  const hiding = wait === "secret" && !approval && !text && !along;
  const blind = pictured && !talks && abilities?.sees === false;
  const other = blind ? whoSees(models.data ?? [], asks.provider, settings.providerConfigs, aiService.getConfig().favoritedModels) : undefined;
  if (!hiding && secret) setSecret("");

  // No answer is looked up as if it were a command.
  const { act: read, decide, settled } = useAct(asked || talks ? "" : shown, choice, sessionId, machine.key);
  // The first letters of a command are not a question yet.
  const begun = !choice && lines.items.length > 0 && /^[^\sA-Z]+$/.test(shown) && !isDefinitelyNaturalLanguage(shown);
  const settle = (value: string, by: (text: string) => Act = decide): Act => {
    if (found) return "run";
    const act = replying || (along && !choice && !talks) ? "agent" : begun || talks || (asked && !choice && !asksAboutIt(value)) ? "run" : by(value);
    return act === "suggest" && working ? "agent" : act;
  };
  const act = settle(shown, asked ? decide : () => read);
  const decision = useDecision(approval, props.onAnswer);
  const said = usePlaceholder({
    sessionId, config, choice, empty: !filled, active, working, replying, looking: lookup.busy,
    taken: taken || wait ? { name: program, here: terminalFocused || talks, waits: wait } : null, hiding,
  });
  const about = offered ? "Drop it here" : along ? (pictured ? (images.shown.length > 1 ? "Ask about them, or just send them" : "Ask about it, or just send it") : "Say what to do with it") : null;
  const placeholder = notes.hint ?? about ?? said.text;
  const offer = notes.hint || about ? null : said.offer;
  const inner = useBoxHeight(height, text);
  const section = useRef<HTMLElement>(null);
  // It sinks into the edge that it stands on, and what is above rides on it. Nothing of it shows below that edge.
  const down = useTransform<number, number>([there, height], ([now, high]) => (1 - now) * (high + 2));
  const cut = useTransform(down, (px) => (px ? `inset(${-SHADOW}px ${-SHADOW}px ${px}px)` : "none"));
  // Once it has gone nothing of it can be found, and it can take the keys as soon as it comes.
  const show = (on: boolean) => {
    section.current!.style.visibility = on ? "" : "hidden";
  };
  useLayoutEffect(() => {
    if (!hidden || !there.get()) show(!hidden);
  }, [hidden, there]);
  useMotionValueEvent(there, "change", (now) => !now && show(false));

  const inUse = () => secretField.current ?? field.current;
  const focus = () => {
    if (!isTouchDevice()) inUse()?.focus({ preventScroll: true });
  };
  /** Nothing to send yet: the caret comes here, and the words that say what to type come forward for a moment. */
  const wantText = () => {
    field.current?.focus();
    setMissed((times) => times + 1);
  };
  const write = (value: string) => {
    setText(value);
    lines.clear();
    words.forget();
    recall.forget();
    setProblem("");
    setMissed(0);
    if (!value.trim()) setFound(null);
  };
  const type = (value: string) => {
    if (lookup.busy) lookup.stop();
    setText(value);
    recall.forget();
    setProblem("");
    setMissed(0);
    if (!value.trim()) setFound(null);
    const caret = field.current?.selectionStart ?? value.length;
    if (toAgent) void words.typed(value, caret);
    else if (taken) lines.clear();
    else if (askedFor(value, caret)?.kind === "file" && (/^\s*@/.test(value) || decide(value) !== "run")) void words.typed(value, caret, true);
    else lines.typed(value, decide(value) === "run");
  };
  const empty = () => {
    write("");
    setTexts([]);
    images.clear();
  };

  const land = async (looking: ReturnType<typeof lookup.look>, asked: string, otherwise: (about: string) => void) => {
    setProblem("");
    lines.clear();
    try {
      const answer = await looking;
      if (answer === undefined) return;
      if (!answer?.command) return otherwise(answer?.about ?? "");
      setText(answer.command);
      setFound({ asked, about: answer.about });
    } catch (e) {
      setProblem(`That did not work: ${sayError(e) || "the model did not answer"}`);
    }
  };
  const find = (asked: string) =>
    land(lookup.look(asked), asked, (about) => setProblem(about || "No command found for that. Try saying it another way."));
  const fix = (failed: Block) =>
    land(lookup.fix(failed), "", (about) => {
      const output = commandSnapshot(failed);
      write(whyRequest(failed.command));
      if (output) setTexts([output]);
      setProblem(about);
    });

  /** `taken` left the box a moment ago. Without it the box still holds what is asked. */
  const ask = async (prompt: string, mode: AssistantMode, steer: boolean, typed = prompt, taken?: string): Promise<boolean> => {
    if (models.isSuccess && !models.data.length && !managed) {
      setText((now) => now || (taken ?? ""));
      setProblem(NO_MODEL);
      return false;
    }
    const sent = { text: taken ?? text, images: images.images, texts };
    const attachment = together(texts);
    if (typed) addToHistory(typed);
    if (taken === undefined) empty();
    if (working) {
      if (steer && mode === "agent" && !along) onSteer(prompt);
      else queue.add({ type: "agent", content: prompt, images: sent.images, mode, attachment });
      return true;
    }
    if (await onAsk(prompt || "Describe the attached images", { mode, images: sent.images, attachment })) return true;
    setText((now) => now || sent.text);
    setTexts((now) => (now.length ? now : sent.texts));
    images.put(sent.images);
    return false;
  };

  /** Pictures for an agent in the terminal stay in the box until its computer has them. */
  const tell = async (typed: string) => {
    if (telling.current) return;
    telling.current = true;
    const slow = setTimeout(setCopying, 400, true);
    const { paths, problem } = await copiesOf(images.images, shell);
    clearTimeout(slow);
    setCopying(false);
    telling.current = false;
    if (problem) return setProblem(problem);
    setText((now) => (now === typed ? "" : now));
    setTexts((now) => now.filter((one) => !texts.includes(one)));
    for (const { id } of images.shown) images.remove(id);
    props.onTold?.(typed, images.images);
    await tellAgent(sessionId, paths, typed, together(texts));
  };

  const letTwoTry = async (request: string, gone: boolean) => {
    const sent = { texts, images: images.images };
    addToHistory(request);
    if (!gone) empty();
    setChoice(null);
    const problem = await props.onTwo(request, { attachment: together(sent.texts), images: sent.images });
    if (!problem) return;
    setText((now) => now || request);
    setTexts((now) => (now.length ? now : sent.texts));
    images.put(sent.images);
    setProblem(problem);
  };

  const deliver = useHandler((command: string, act: Act, steer: boolean, gone = false) => {
    const value = command.trim();
    if (act === "suggest") return void find(value);
    if (act === "two") return void letTwoTry(value, !!gone);
    if (act !== "run") return void ask(value, act, steer, value, gone ? command : undefined);
    if (talks && along) return void tell(command);
    if (!gone) empty();
    if (toAgent) {
      typeLine(sessionId, /^[/$]/.test(value) ? value : command);
      props.onTold?.(value);
      return void words.sent(value).then((isOnScreen) => isOnScreen && props.onShowTerminal());
    }
    if (taken && !working) return typeLine(sessionId, command);
    const line = runnable(command);
    if (working) queue.add({ type: "command", content: line });
    else onRun(line);
  });

  const send = (forced?: Act, steer = false) => {
    if (images.busy || (online && !isDrawn)) {
      held.current = { forced, steer };
      return;
    }
    const command = !lines.isGiven && lines.ghost && lines.items[0].note ? lines.items[0].line : shown;
    const value = command.trim();
    if (notes.marked) {
      if (!notes.add(value)) return wantText();
      write("");
      return field.current?.focus();
    }
    if (notes.waiting && online && (!value || (forced ?? settle(value)) !== "run")) return void notes.send(value, (prompt) => ask(prompt, "agent", steer, value), empty);
    if (!value && !pictured) return asked && online ? typeLine(sessionId, "") : wantText();
    if (!online) {
      if (props.onRevive()) held.current = { forced, steer, starts: true };
      return;
    }
    if (!talks && (value === "/clear" || value === "/log")) {
      empty();
      return onSlash(value === "/clear" ? "clear" : "log");
    }
    const next = forced ?? settle(value);
    const known = next === "run" || forced || replying || along ? null : settled(value);
    if (along || (!known && !late.current)) return deliver(command, next, steer);
    empty();
    const mine = Promise.all([late.current, known]).then(() => deliver(command, known ? decide(value) : next, steer, true));
    late.current = mine;
    void mine.finally(() => {
      if (late.current === mine) late.current = null;
    });
  };

  const sendLater = useHandler(send);
  useEffect(() => {
    const was = held.current;
    if (images.busy || !was || !isDrawn || (was.starts && !online)) return;
    held.current = null;
    sendLater(was.forced, was.steer);
  }, [images.busy, isDrawn, online, sendLater]);

  const onPaste = (e: ClipboardEvent) => {
    if (images.paste(e)) return e.preventDefault();
    const long = !taken && !asked && choice !== "run" ? longPaste(e.clipboardData.getData("text/plain")) : null;
    if (!long) return;
    e.preventDefault();
    setTexts((was) => [...was, long]);
  };
  const unpack = (at: number) => {
    setTexts((was) => was.filter((_, i) => i !== at));
    if (field.current) replaceText(field.current, field.current.selectionStart, field.current.selectionEnd, texts[at].text);
  };

  const accept = ({ line, caret = line.length }: Suggestion) => {
    flushSync(() => write(line));
    field.current?.focus();
    field.current?.setSelectionRange(caret, caret);
  };
  const sendSecret = () => {
    if (!online) return;
    typeLine(sessionId, secret);
    setSecret("");
  };
  const press = () => {
    if (hiding && (secret || !working)) return sendSecret();
    if (lookup.busy) return lookup.stop();
    if (searching) return lines.picked ? accept(lines.picked) : wantText();
    if (lines.picked?.kind === "file") return accept(lines.picked);
    if (isBegun) return accept(lines.items[0]);
    if (isBare) return field.current?.focus();
    if (working && !filled && !notes.waiting) return onStop();
    if (busy && !filled) return pressKeys(sessionId, ESC);
    if (state.does === "next") return props.onNext();
    send();
  };
  const search = () => {
    lines.find(text, text);
    field.current?.focus();
  };
  // The menus keep their identity while someone types.
  const onPress = useHandler(press);
  const onSearch = useHandler(search);
  const onImages = useHandler(() => picker.current?.click());
  const onAddText = useHandler((more: Attachment) => setTexts((was) => [...was, more]));
  /** Begins a name as if somebody had typed its sign. */
  const onSign = useHandler((sign: "/" | "@") => {
    const el = field.current!;
    const { selectionStart: from, selectionEnd: to } = el;
    replaceText(el, from, to, /\S$/.test(text.slice(0, from)) ? ` ${sign}` : sign);
  });
  const onModel = useHandler(() => setChoosingModel(true));
  const onChoose = useHandler((next: Act | null) => {
    setChoice(next);
    setFound(null);
    focus();
  });
  const onSteerNow = useHandler(() => send(undefined, true));
  const offerTwo = useHandler((e: Event) => {
    if ((e as CustomEvent<{ sessionId: string }>).detail.sessionId !== sessionId) return;
    if (canTwo) return onChoose("two");
    setProblem(two ? "Something is being tried here already. Decide about that first." : "Two agents need a project with Git and at least one commit.");
    focus();
  });
  useEffect(() => {
    window.addEventListener("tron:letTwoTry", offerTwo);
    return () => window.removeEventListener("tron:letTwoTry", offerTwo);
  }, [offerTwo]);

  const takeOffer = () => {
    if (!offer) return;
    if (offer.does === "fix") return void fix(offer.failed);
    write(placeholder);
    if (offer.does === "run") setFound({ asked: "", about: "" });
  };
  const stepBack = () => {
    if (lines.search) return write(lines.search.before);
    if (lines.open) return lines.close();
    if (lookup.busy) return lookup.stop();
    if (found) {
      setText(found.asked);
      return setFound(null);
    }
    if (notes.marked) return notes.unmark();
    if (text) return lines.clear();
    if (choice) return setChoice(null);
    if (busy) return pressKeys(sessionId, ESC);
    const back = queue.takeBack();
    if (back) write(back);
    else props.onLeave();
  };
  const upOrDown = (step: 1 | -1): boolean => {
    if (lines.open) {
      lines.move(step);
      return true;
    }
    const el = field.current!;
    if (step < 0 ? !onFirstLine(el) : !onLastLine(el)) return false;
    const line = step < 0 ? recall.older(text) : recall.newer();
    if (line !== null) {
      setText(line);
      lines.clear();
    } else if (step > 0 && lines.items.length) lines.move(1);
    return line !== null || lines.items.length > 0;
  };

  /** The keys of a shell reach the terminal from here too, as long as they would not change what is typed. */
  const control = (key: string, holds: boolean): boolean => {
    if (key === "l") pressKeys(sessionId, CLEAR);
    else if (CONTROL[key] && !holds && (key === "c" || taken || wait)) pressKeys(sessionId, CONTROL[key]);
    else if (key === "c" && taken) pressKeys(sessionId, CONTROL.c);
    else return false;
    return true;
  };

  const onSecretKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const ctrl = e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
    const sends = e.key === "Enter";
    if (!sends && !(ctrl && e.key === "c" && control("c", false))) return;
    e.preventDefault();
    e.stopPropagation();
    if (sends && !e.repeat) sendSecret();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey;
    const ctrl = e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };

    if (approval) {
      if (e.key === "Enter") {
        done();
        if (plain && !e.repeat) decision.yes();
      } else if (e.key === "Escape") {
        done();
        decision.no();
      } else decision.stir();
      return;
    }
    if (matchesHotkey(e, hotkeys.cycleMode)) {
      done();
      const order = canTwo ? ORDER : ORDER.filter((act) => act !== "two");
      return setChoice(order[(order.indexOf(choice) + 1) % order.length]);
    }
    if (ctrl && e.key === "c" && lookup.busy) {
      done();
      return lookup.stop();
    }
    if (ctrl && e.key === "r") {
      done();
      return searching ? lines.move(1) : search();
    }
    if (ctrl && shellEditing(e.currentTarget, e.key)) return done();
    if (ctrl && !working && online) {
      const { selectionStart, selectionEnd } = e.currentTarget;
      // Where Ctrl+C copies, it does so first.
      if (e.key === "c" && selectionStart !== selectionEnd && !hasCommandKey) return;
      if (control(e.key, !!text)) return done();
      // A shell drops the line. Here it can be brought back.
      if (e.key === "c" && text) {
        done();
        return replaceText(e.currentTarget, 0, text.length, "");
      }
    }

    if (e.key === "Enter") {
      if (matchesHotkey(e, hotkeys.forceCommand)) {
        done();
        return send("run");
      }
      if (matchesHotkey(e, hotkeys.forceAgent)) {
        done();
        return send("agent");
      }
      if (e.shiftKey) return;
      done();
      if (e.repeat) return;
      if (e.altKey && filled) return send(undefined, true);
      if (filled || searching || notes.waiting || asked || state.does === "next") press();
      else if (!working) wantText();
      return;
    }
    if (e.key === "Tab" && plain) {
      const given = lines.isGiven && (lines.picked ?? lines.items[0]);
      if (given) {
        done();
        return accept(given);
      }
      const line = lines.picked?.line ?? (lines.ghost ? text + lines.ghost : "");
      if (!line && !offer && !text && !lookup.busy) return;
      done();
      if (line) {
        setText(line);
        lines.clear();
        if (!searching) lines.typed(line, true);
      } else if (!text) takeOffer();
      else if (act === "run" && !text.includes("\n") && atEnd(e.currentTarget))
        void lines.complete(text).then((whole) => {
          if (!whole) return;
          setText(whole);
          lines.typed(whole, true);
        });
      return;
    }
    if (e.key === "ArrowRight" && plain && lines.ghost && atEnd(e.currentTarget)) {
      done();
      return write(text + lines.ghost);
    }
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && plain) {
      if (upOrDown(e.key === "ArrowUp" ? -1 : 1)) done();
      return;
    }
    if (e.key === "Escape" && plain) {
      done();
      stepBack();
    }
  };

  useImperativeHandle(props.ref, () => ({
    use: (more, { mode, attachment } = {}) => {
      setText((now) => (now.trim() ? `${now.trimEnd()}\n${more}` : more));
      lines.clear();
      setFound(null);
      if (mode) setChoice(mode);
      if (attachment) setTexts((now) => [...now, attachment]);
      field.current?.focus();
    },
    giveBack: (sent, pictures) => {
      setText((now) => now || sent);
      images.put(pictures);
    },
    add: (files) => {
      images.add(files);
      focus();
    },
    focus,
    isFilled: () => !!text.trim() || along,
    tell: async ({ text: words, attachment, images: pictures }) => {
      const lay = () => {
        setText((now) => (now.trim() ? `${now.trimEnd()}\n${words}` : words));
        if (attachment) setTexts((now) => [...now, attachment]);
        images.put(pictures);
        return false;
      };
      if (!online || approval || asked || wait === "secret") return lay();
      if (toAgent) {
        const { paths, problem } = await copiesOf(pictures, shell);
        if (problem) setProblem(problem);
        if (problem) return lay();
        props.onTold?.(words, pictures);
        await tellAgent(sessionId, paths, words, attachment);
        return true;
      }
      const about = { mode: "agent" as const, images: pictures, attachment };
      if (!working) return (await onAsk(words, about)) || lay();
      queue.add({ type: "agent", content: words, ...about });
      return true;
    },
  }));

  const here = active && !terminalFocused && online;
  const state: KeyState = hiding && (secret || !working)
    ? { word: secret ? "Send" : "", does: secret ? "send" : "focus", strong: here && !!secret, plain: true }
    : isBare ? { word: "", does: "focus", strong: false }
    : isBegun ? { word: "Use", does: "pick", strong: false }
    : busy && !filled ? { word: "Stop", does: "stop", strong: false }
    : keyState({ act, fixed: !!choice, filled, working, replying, searching, looking: lookup.busy, here, taken, asked, marking: !!notes.marked, notes: notes.waiting > 0, next });
  const keys = touch && !reads && (terminalFocused || (!filled && (fullScreen || (talks && !short))));
  /** The agent there has commands to choose from, and one can begin. */
  const calls = toAgent && !text.trim() ? agentToRead(sessionId) : null;
  const chips = touch && !searching && !lines.isGiven && text.trim() ? lines.items.slice(0, CHIPS) : [];
  const note =
    lookup.busy ? <BoxNote busy>Finding the command…</BoxNote>
    : copying ? <BoxNote busy>Copying to {machine.name}…</BoxNote>
    : problem ? <BoxNote action={problem === NO_MODEL ? { label: "Add a model", run: () => openSettingsTab("ai") } : undefined}>{problem}</BoxNote>
    : found?.about ? <BoxNote>{found.about}</BoxNote>
    : blind ? (
      <BoxNote action={other ? { label: `Use ${shortName(other)}`, run: () => updateSessionConfig(sessionId, configFor(other, settings.providerConfigs)) } : { label: "Choose another", run: () => setChoosingModel(true) }}>
        {shortName({ name: asks.model, provider: asks.provider })} can’t look at images.
      </BoxNote>
    )
    : limit && !text && !along ? <BoxNote action={{ label: limit.label, run: limit.act }}>{limit.goesOn ? limit.text : `${limit.name}. ${limit.text}`}</BoxNote>
    : null;

  return (
    <motion.section
      ref={section}
      className="box"
      style={{ height, y: down, clipPath: cut }}
      inert={hidden}
      aria-label="Command or request"
      data-testid="box"
      data-tutorial="smart-input"
      data-short={short || undefined}
      data-asking={!!approval || undefined}
      data-offered={offered || undefined}
      onClick={(e) => {
        if (e.target === e.currentTarget.querySelector(".box-fields")) inUse()?.focus();
      }}
    >
      <div ref={inner} className="box-inner">
        {trouble}
        {!approval && (verdict ?? two ?? checks)}
        {approval && <Decision approval={approval} machine={approval.here ? thisComputer : machine} decision={decision} />}
        {!approval && talks && !text && !along && !short && <AgentChoices sessionId={sessionId} />}
        {!approval && !verdict && !talks && asker && !text && !along && !short && <AgentChoices key={asker.sessionId} {...asker} />}
        {!approval && !verdict && queue.items.length > 0 && <Queue items={queue.items} paused={queue.paused} working={working} actions={queue.actions} />}
        {!approval && lines.open && !chips.length && (
          <SuggestionList id={listId} items={lines.items} at={lines.at} searching={searching} onPick={accept} />
        )}
        {!approval && (images.shown.length > 0 || texts.length > 0 || notes.marked) && (
          <Attachments
            images={images.shown}
            texts={texts}
            onRemoveImage={images.remove}
            onRemoveText={(at) => setTexts((was) => was.filter((_, i) => i !== at))}
            onUnpack={unpack}
            mark={notes.marked}
            onUnmark={notes.unmark}
          />
        )}
        {!approval && note}
        <div className="box-fields" data-away={!!approval || !!verdict || undefined}>
          {hiding ? (
            <Secret ref={secretField} placeholder={said.text} value={secret} autoFocus={touch && here} onText={setSecret} onKeyDown={onSecretKeyDown} onFocus={onFocus} />
          ) : <Composer
            field={field}
            text={shown}
            ghost={lines.ghost}
            more={lines.open ? 0 : lines.items.length - 1}
            command={!!shown && act === "run" && !talks}
            placeholder={searching ? "Search earlier commands" : placeholder}
            onTake={offer && !searching && (here || touch) ? takeOffer : undefined}
            question={offer?.does === "run" && !searching ? offer.question : undefined}
            missed={missed}
            onNoticed={() => setMissed(0)}
            list={lines.open ? { id: listId, at: lines.at } : undefined}
            onText={type}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onFocus={onFocus}
          />}
          {!approval && (
            <div className="box-row">
              {keys ? (
                <>
                  {talks && <AddMenu sessionId={sessionId} calls={calls} onImages={onImages} onText={onAddText} onSign={onSign} />}
                  <TerminalKeys sessionId={sessionId} forAgent={talks} />
                </>
              ) : (
                <>
                  {chips.length > 0 ? (
                    <div className="box-chips">
                      {chips.map(({ line }) => (
                        <button key={line} type="button" onPointerDown={keepFocus} onClick={() => { setText(line); lines.clear(); }}>
                          <code>{line}</code>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <>
                      {!hiding && <AddMenu sessionId={sessionId} calls={calls} onImages={onImages} onText={onAddText} onSign={taken && !toAgent ? undefined : onSign} onHistory={talks ? undefined : onSearch} />}
                      <button
                        type="button"
                        className="box-machine"
                        title="Go to another session"
                        onPointerDown={keepFocus}
                        onClick={() => window.dispatchEvent(new Event("tron:openCommandPalette"))}
                      >
                        <i className="dot" />
                        <span>{machine.name}</span>
                      </button>
                    </>
                  )}
                  <span className="box-end">
                    {working ? <Working onShow={props.onShowThread} />
                      : hiding ? null
                      : talks && !notes.to && holds?.used ? <TheirContext agent={program} holds={holds} isFree={!busy} onShorten={() => void tellAgent(sessionId, [], "/compact", null)} />
                      : notes.to || talks ? <span className="box-model"><span>{notes.to ?? program}</span></span>
                      : <ModelMenu sessionId={sessionId} thinks={!!abilities?.thinks} open={choosingModel} onOpenChange={setChoosingModel} />}
                    <ContextRing sessionId={sessionId} hidden={working || hiding || talks} onModel={onModel} onNew={props.onNew} />
                    <Key
                      state={state}
                      choice={choice}
                      to={taken ? program : null}
                      two={canTwo}
                      filled={filled}
                      working={working}
                      onPress={onPress}
                      onChoose={onChoose}
                      onSteer={onSteerNow}
                      onStop={onStop}
                      onAway={props.onAway}
                      onKeepFixing={next === "Fix" && state.does === "next" ? props.onKeepFixing : undefined}
                    />
                  </span>
                </>
              )}
            </div>
          )}
        </div>
      </div>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        accept="image/*"
        onChange={(e) => {
          images.add([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />
    </motion.section>
  );
});
