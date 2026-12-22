import { memo, useEffect, useId, useImperativeHandle, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { motion, type MotionValue } from "framer-motion";
import { useConfig } from "../../contexts/ConfigContext";
import { useHistory } from "../../contexts/HistoryContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines } from "../../contexts/MachineContext";
import { useHandler } from "../../hooks/useHandler";
import { matchesHotkey } from "../../hooks/useHotkey";
import { useAllConfiguredModels } from "../../hooks/useModels";
import { aiService } from "../../services/ai";
import { isCliAgentProvider } from "../../services/ai/cliAgent/providers";
import type { Block } from "../../services/blocks";
import { useAlternateBuffer } from "../../services/terminalBuffer";
import { useNotes } from "../changes/notes";
import type { AttachedImage } from "../../types";
import { isDefinitelyNaturalLanguage } from "../../utils/commandClassifier";
import { isTouchDevice } from "../../utils/platform";
import { commandSnapshot, type AssistantMode, type Attachment } from "../agent/assistant";
import { AddMenu } from "./AddMenu";
import type { Approval } from "./approval";
import { Attachments } from "./Attachments";
import { BoxNote } from "./BoxNote";
import { Composer } from "./Composer";
import { ContextRing } from "./ContextRing";
import { Decision, useDecision, type Answer } from "./Decision";
import { atEnd, onFirstLine, onLastLine, shellEditing } from "./editing";
import { whyRequest } from "./fix";
import { keepFocus, Key } from "./Key";
import { keyState, type Act } from "./keyState";
import { ModelMenu } from "./ModelMenu";
import { Queue, type QueueActions, type QueueItem } from "./Queue";
import { SuggestionList } from "./SuggestionList";
import { TerminalKeys } from "./TerminalKeys";
import { useAct } from "./useAct";
import { useBoxHeight } from "./useBoxHeight";
import { useDraft } from "./useDraft";
import { IMAGE_TYPES, useImages } from "./useImages";
import { useLookup } from "./useLookup";
import { usePlaceholder } from "./usePlaceholder";
import { useRecall } from "./useRecall";
import { useSuggestions } from "./useSuggestions";
import { Working } from "./Working";

const ORDER: (Act | null)[] = [null, "run", "agent", "ask", "plan", "suggest"];
const CHIPS = 3;
const NO_MODEL = "Add a model to ask questions. Commands work without one.";

export interface AskOptions {
  mode: AssistantMode;
  images: AttachedImage[];
  attachment: Attachment | null;
}

export interface BoxHandle {
  /** Puts a text in the box to look at first, on a new line when there is one already. */
  use: (text: string, more?: { mode?: AssistantMode; attachment?: Attachment | null }) => void;
  /** Gives back what was sent, unless something else has been typed since. */
  giveBack: (text: string) => void;
  focus: () => void;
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
  hidden: boolean;
  /** Only room for one row. */
  short: boolean;
  active: boolean;
  terminalFocused: boolean;
  draft: string | undefined;
  /** The agent is busy. */
  working: boolean;
  /** The agent asked something and waits for the answer. */
  replying: boolean;
  online: boolean;
  /** What happened to the connection or the shell, with what to do about it. */
  trouble: ReactNode;
  /** What the model can do besides text. */
  sees: boolean;
  thinks: boolean;
  approval: Approval | null;
  queue: BoxQueue;
  onDraft: (text: string | undefined) => void;
  onFocus: () => void;
  onRun: (command: string) => void;
  onAsk: (prompt: string, options: AskOptions) => Promise<boolean>;
  onSteer: (text: string) => void;
  onStop: () => void;
  onSlash: (command: "clear" | "log") => void;
  onAnswer: (answer: Answer) => void;
  onShowThread: () => void;
  onNew: () => void;
}

const together = (texts: Attachment[]): Attachment | null =>
  texts.length < 2 ? (texts[0] ?? null) : { label: texts.map((t) => t.label).join(", "), text: texts.map((t) => `${t.label}\n${t.text}`).join("\n\n") };

/** The one place to type. What is typed runs in the terminal or goes to the agent, and the key says which. */
export const Box = memo(function Box(props: BoxProps) {
  const { sessionId, height, hidden, short, active, terminalFocused, working, replying, online, trouble, sees, thinks, approval, queue } = props;
  const { onRun, onAsk, onSteer, onStop, onSlash } = props;
  const { hotkeys } = useConfig();
  const { sessions, openSettingsTab } = useLayout();
  const { addToHistory } = useHistory();
  const { machineOf, here: thisComputer } = useMachines();
  const models = useAllConfiguredModels();
  const fullScreen = useAlternateBuffer(sessionId);
  const listId = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  const [text, setText] = useDraft(props.draft, props.onDraft);
  const [choice, setChoice] = useState<Act | null>(null);
  const [texts, setTexts] = useState<Attachment[]>([]);
  const [problem, setProblem] = useState("");
  const [choosingModel, setChoosingModel] = useState(false);
  /** A command found for a description: it runs as it is, and Esc brings the description back. */
  const [found, setFound] = useState<{ asked: string; about: string } | null>(null);
  const images = useImages(setProblem);
  const lookup = useLookup(sessionId, sessions.get(sessionId)?.aiConfig);
  const recall = useRecall();
  const lines = useSuggestions(sessionId, text);
  const notes = useNotes(sessionId);

  const config = sessions.get(sessionId)?.aiConfig;
  const machine = machineOf(sessionId);
  const managed = isCliAgentProvider(config?.provider || aiService.getConfig().provider);
  const touch = isTouchDevice();
  const searching = !!lines.search;
  const shown = lines.picked && !searching ? lines.picked.line : text;
  const along = images.images.length > 0 || texts.length > 0;
  const filled = !!shown.trim() || images.images.length > 0;
  const { act: read, decide } = useAct(shown, choice);
  // The first letters of a command are not a question yet.
  const begun = !choice && lines.items.length > 0 && /^[^\sA-Z]+$/.test(shown) && !isDefinitelyNaturalLanguage(shown);
  const settle = (value: string, by: (text: string) => Act = decide): Act => {
    if (found) return "run";
    const act = replying || (along && !choice) ? "agent" : begun ? "run" : by(value);
    return act === "suggest" && working ? "agent" : act;
  };
  const act = settle(shown, () => read);
  const decision = useDecision(approval, props.onAnswer);
  const said = usePlaceholder({ sessionId, config, choice, empty: !filled, active, working, replying, looking: lookup.busy });
  const placeholder = notes.hint ?? said.text;
  const offer = notes.hint ? null : said.offer;
  const inner = useBoxHeight(height, text);

  const focus = () => {
    if (!isTouchDevice()) field.current?.focus({ preventScroll: true });
  };
  const write = (value: string) => {
    setText(value);
    lines.clear();
    recall.forget();
    setProblem("");
    if (!value.trim()) setFound(null);
  };
  const type = (value: string) => {
    if (lookup.busy) lookup.stop();
    setText(value);
    recall.forget();
    setProblem("");
    if (!value.trim()) setFound(null);
    lines.typed(value, decide(value) === "run");
  };
  const empty = () => {
    write("");
    setTexts([]);
    images.put([]);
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
      setProblem(`That did not work: ${e instanceof Error && e.message ? e.message : "the model did not answer"}`);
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

  const ask = async (prompt: string, mode: AssistantMode, steer: boolean, typed = prompt): Promise<boolean> => {
    if (models.isSuccess && !models.data.length && !managed) {
      setProblem(NO_MODEL);
      return false;
    }
    const sent = { text, images: images.images, texts };
    const attachment = together(texts);
    if (typed) addToHistory(typed);
    empty();
    if (working) {
      if (steer && mode === "agent" && !along) onSteer(prompt);
      else queue.add({ type: "agent", content: prompt, images: sent.images, mode, attachment });
      return true;
    }
    if (await onAsk(prompt || "Describe the attached images", { mode, images: sent.images, attachment })) return true;
    setText((now) => now || sent.text);
    setTexts((now) => (now.length ? now : sent.texts));
    images.put((now) => (now.length ? now : sent.images));
    return false;
  };

  const send = (forced?: Act, steer = false) => {
    const command = lines.ghost && lines.items[0].note ? lines.items[0].line : shown;
    const value = command.trim();
    if (notes.marked) {
      if (notes.add(value)) write("");
      return field.current?.focus();
    }
    if (notes.waiting && online && (!value || (forced ?? settle(value)) !== "run")) return void notes.send(value, (prompt) => ask(prompt, "agent", steer, value), empty);
    if (!value && !images.images.length) return field.current?.focus();
    if (!online) return;
    if (value === "/clear" || value === "/log") {
      empty();
      return onSlash(value === "/clear" ? "clear" : "log");
    }
    const next = forced ?? settle(value);
    if (next === "suggest") return void find(value);
    if (next !== "run") return void ask(value, next, steer);
    addToHistory(value);
    empty();
    if (working) queue.add({ type: "command", content: value });
    else onRun(value);
  };

  const accept = (line: string) => {
    write(line);
    field.current?.focus();
  };
  const press = () => {
    if (lookup.busy) return lookup.stop();
    if (searching) return lines.picked && accept(lines.picked.line);
    if (working && !filled && !notes.waiting) return onStop();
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
  const onModel = useHandler(() => setChoosingModel(true));
  const onChoose = useHandler((next: Act | null) => {
    setChoice(next);
    setFound(null);
    focus();
  });
  const onSteerNow = useHandler(() => send(undefined, true));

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
    const back = queue.takeBack();
    if (back) write(back);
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

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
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
      const order = managed ? ORDER.filter((a) => a !== "ask" && a !== "plan") : ORDER;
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
      if (filled || searching || notes.waiting) press();
      return;
    }
    if (e.key === "Tab" && plain) {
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
    giveBack: (sent) => setText((now) => now || sent),
    focus,
  }));

  useEffect(() => {
    if (!active || terminalFocused) return;
    const timer = setTimeout(() => {
      const at = document.activeElement;
      if (at?.closest("[role=dialog], [role=menu], .xterm") || (at?.matches("input, textarea") && at !== field.current)) return;
      focus();
    }, 50);
    return () => clearTimeout(timer);
  }, [active, approval, terminalFocused]);

  const here = active && !terminalFocused && online;
  const state = keyState({ act, fixed: !!choice, filled, working, replying, searching, looking: lookup.busy, here, marking: !!notes.marked, notes: notes.waiting > 0 });
  const keys = touch && (terminalFocused || fullScreen);
  const chips = touch && !searching && text.trim() ? lines.items.slice(0, CHIPS) : [];
  const note =
    lookup.busy ? <BoxNote busy>Finding the command…</BoxNote>
    : problem ? <BoxNote action={problem === NO_MODEL ? { label: "Add a model", run: () => openSettingsTab("ai") } : undefined}>{problem}</BoxNote>
    : found?.about ? <BoxNote>{found.about}</BoxNote>
    : null;

  return (
    <motion.section
      className="box"
      style={{ height }}
      aria-label="Command or request"
      data-testid="box"
      data-tutorial="smart-input"
      hidden={hidden}
      data-short={short || undefined}
      data-asking={!!approval || undefined}
      onDragOver={(e) => {
        if (sees && e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDrop={(e) => {
        if (!sees || !e.dataTransfer.files.length) return;
        e.preventDefault();
        void images.add(e.dataTransfer.files);
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget.querySelector(".box-fields")) field.current?.focus();
      }}
    >
      <div ref={inner} className="box-inner">
        {trouble}
        {approval && <Decision approval={approval} machine={approval.here ? thisComputer : machine} decision={decision} />}
        {!approval && queue.items.length > 0 && <Queue items={queue.items} paused={queue.paused} working={working} actions={queue.actions} />}
        {!approval && lines.open && !chips.length && (
          <SuggestionList id={listId} items={lines.items} at={lines.at} searching={searching} onPick={(item) => accept(item.line)} />
        )}
        {!approval && note}
        {!approval && (along || notes.marked) && (
          <Attachments
            images={images.images}
            texts={texts}
            onRemoveImage={images.remove}
            onRemoveText={(at) => setTexts((was) => was.filter((_, i) => i !== at))}
            mark={notes.marked}
            onUnmark={notes.unmark}
          />
        )}
        <div className="box-fields" data-away={!!approval || undefined}>
          <Composer
            field={field}
            text={shown}
            ghost={lines.ghost}
            more={lines.open ? 0 : lines.items.length - 1}
            command={!!shown && act === "run"}
            placeholder={searching ? "Search earlier commands" : placeholder}
            onTake={offer && !searching && (here || touch) ? takeOffer : undefined}
            offersCommand={offer?.does === "run" && !searching}
            list={lines.open ? { id: listId, at: lines.at } : undefined}
            onText={type}
            onKeyDown={onKeyDown}
            onPaste={(e) => sees && images.paste(e)}
            onFocus={props.onFocus}
          />
          {!approval && (
            <div className="box-row">
              {keys ? <TerminalKeys sessionId={sessionId} /> : (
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
                      <AddMenu sessionId={sessionId} sees={sees} onImages={onImages} onText={onAddText} onHistory={onSearch} />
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
                      : notes.to ? <span className="box-model"><span>{notes.to}</span></span>
                      : <ModelMenu sessionId={sessionId} thinks={thinks} open={choosingModel} onOpenChange={setChoosingModel} />}
                    <ContextRing sessionId={sessionId} hidden={working} onModel={onModel} onNew={props.onNew} />
                    <Key
                      state={state}
                      choice={choice}
                      managed={managed}
                      filled={filled}
                      working={working}
                      onPress={onPress}
                      onChoose={onChoose}
                      onSteer={onSteerNow}
                      onStop={onStop}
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
        accept={IMAGE_TYPES.join(",")}
        onChange={(e) => {
          void images.add(e.target.files ?? []);
          e.target.value = "";
        }}
      />
    </motion.section>
  );
});
