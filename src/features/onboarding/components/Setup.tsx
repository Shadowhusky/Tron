import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { motion } from "framer-motion";
import { Check } from "lucide-react";
import { Reveal } from "../../../components/ui/Reveal";
import { useConfig } from "../../../contexts/ConfigContext";
import { useTheme } from "../../../contexts/ThemeContext";
import { pauseHotkeys } from "../../../hooks/useHotkey";
import { bringIntoView } from "../../../utils/bringIntoView";
import { fadeIn } from "../../../utils/motion";
import { Looks } from "../../settings/components/Looks";
import { LOOKS } from "../../settings/looks";
import { PROVIDER_NAMES } from "../../../services/ai/providerNames";

import { useModelConfig } from "../../settings/useModelConfig";
import { ModelStep } from "./ModelStep";
import { TryStep } from "./TryStep";

const STEPS = ["looks", "model", "try"] as const;
type StepId = (typeof STEPS)[number];

interface StepProps {
  id: StepId;
  name: string;
  /** Shown once the step is folded. */
  answer?: string;
  current: StepId;
  /** The last step somebody got to. */
  furthest: StepId;
  onOpen: () => void;
  children: ReactNode;
}

const before = (a: StepId, b: StepId) => STEPS.indexOf(a) < STEPS.indexOf(b);

/** Done steps fold to their name and answer and can be opened again. Later ones are only their name. */
function Step({ id, name, answer, current, furthest, onOpen, children }: StepProps) {
  const open = id === current;
  const done = !open && !!answer && before(id, furthest);
  const content = useRef<HTMLDivElement>(null);
  const arrive = () => {
    const el = content.current;
    if (!el) return;
    bringIntoView(el);
    if (el.contains(document.activeElement)) return;
    (el.querySelector<HTMLElement>("[data-kind='primary']") ?? el).focus({ preventScroll: true });
  };
  return (
    <section className="setup-step" data-state={open ? "open" : done ? "done" : "later"} data-testid={`setup-${id}`} aria-current={open ? "step" : undefined}>
      <h2>
        {done ? (
          <button type="button" aria-label={`${name}: ${answer}. Change it`} onClick={onOpen}>
            {name}
            <span>
              <Check aria-hidden />
              <span>{answer}</span>
            </span>
          </button>
        ) : (
          name
        )}
      </h2>
      <Reveal open={open} onOpened={arrive}>
        <div ref={content} className="setup-content" tabIndex={-1}>
          {children}
        </div>
      </Reveal>
    </section>
  );
}

interface SetupProps {
  onDone: () => void;
  onTour: () => void;
  onTry: (prompt: string) => void;
}

/** Two choices and something to try, on one page. Every choice counts at once, so leaving loses nothing. */
export function Setup({ onDone, onTour, onTry }: SetupProps) {
  const { config } = useConfig();
  const { theme } = useTheme();
  const { inUse } = useModelConfig();
  // Whoever has been here before comes for the model.
  const [step, setStep] = useState<StepId>(config.configured ? "model" : "looks");
  const [furthest, setFurthest] = useState(step);
  const [model, setModel] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  const go = (to: StepId) => {
    setStep(to);
    if (before(furthest, to)) setFurthest(to);
  };

  useEffect(() => pauseHotkeys(), []);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector<HTMLElement>("[data-first]")?.focus({ preventScroll: true });
    return () => el.close();
  }, []);

  const shared = (id: StepId) => ({ id, current: step, furthest, onOpen: () => go(id) });
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    if (!e.defaultPrevented) onDone();
    e.preventDefault();
  };

  return (
    <motion.dialog
      ref={dialog}
      className="setup"
      data-testid="onboarding-wizard"
      aria-labelledby="setup-title"
      variants={fadeIn}
      initial="hidden"
      animate="visible"
      exit="exit"
      onKeyDown={onKeyDown}
      onCancel={(e) => e.preventDefault()}
    >
      <div className="setup-sheet">
        <header className="setup-head drag-region">
          <button type="button" className="button" data-kind="ghost" data-testid="onboarding-skip" data-hidden={step === "try" || undefined} onClick={onDone}>
            Skip for now
          </button>
        </header>
        <div className="setup-scroll">
          <div className="setup-page">
            <h1 id="setup-title">Set up Tron</h1>
            <p>Two choices. Both can change later in Settings.</p>

            <Step {...shared("looks")} name="How it looks" answer={LOOKS.find((l) => l.theme === theme)?.label}>
              <Looks />
              <button type="button" className="button" data-kind="primary" data-first data-testid="onboarding-next" onClick={() => go("model")}>
                Continue
              </button>
            </Step>

            <Step {...shared("model")} name="Which model answers" answer={model || (inUse ? PROVIDER_NAMES[inUse] : undefined)}>
              <ModelStep
                onAnswered={(name, seconds) => {
                  setModel(`${name}, ${seconds.toFixed(1)} s`);
                  go("try");
                }}
              />
            </Step>

            <Step {...shared("try")} name="Try it">
              <TryStep onTry={onTry} onDone={onDone} onTour={onTour} />
            </Step>
          </div>
        </div>
      </div>
    </motion.dialog>
  );
}
