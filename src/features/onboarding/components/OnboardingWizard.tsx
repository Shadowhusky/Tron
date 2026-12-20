import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Bot,
  Check,
  ChevronLeft,
  Command,
  Gem,
  Monitor,
  Moon,
  Sun,
  Terminal,
  X,
} from "lucide-react";
import { TronMark } from "../../../components/layout/TronMark";
import { useTheme } from "../../../contexts/ThemeContext";
import { useConfig } from "../../../contexts/ConfigContext";
import { formatHotkey } from "../../../hooks/useHotkey";
import type { AIConfig } from "../../../types";
import { useProviderSetup } from "../../settings/components/useProviderSetup";
import { ProviderSetup } from "../../settings/components/ProviderSetup";
import {
  normalizeProvider,
  providerIssue,
} from "../../../services/ai/providerSetup";

const themes = [
  ["system", "System", Monitor],
  ["dark", "Dark", Moon],
  ["light", "Light", Sun],
  ["modern", "Modern", Gem],
] as const;
const views = [
  [
    "terminal",
    "Terminal",
    Terminal,
    "Type commands directly. Open the assistant whenever you need it.",
  ],
  [
    "agent",
    "Agent",
    Bot,
    "Keep the conversation in view while the agent works in your terminal.",
  ],
] as const;
const steps = ["Appearance", "View Mode", "Intelligence", "Highlights"];
interface Props {
  onComplete: (config?: AIConfig) => void;
  onDismiss: () => void;
}

export default function OnboardingWizard({ onComplete, onDismiss }: Props) {
  const { theme, setTheme, viewMode, setViewMode } = useTheme();
  const { hotkeys } = useConfig();
  const [step, setStep] = useState(0);
  const [verified, setVerified] = useState<AIConfig>();
  const setup = useProviderSetup();
  const dialog = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const waiting = setup.status.kind === "testing";
  const failed = setup.status.kind === "error";
  const skip = () => {
    setup.cancel();
    setVerified(undefined);
    setStep(3);
  };
  const next = async () => {
    if (step === 3) {
      onComplete(verified);
      return;
    }
    if (step < 2) {
      setStep(step + 1);
      return;
    }
    if (waiting || setup.scanning) return;
    if (failed) {
      skip();
      return;
    }
    if (setup.status.kind === "verified" || (await setup.test())) {
      setVerified(normalizeProvider(setup.draft));
      setStep(3);
    }
  };
  useLayoutEffect(() => {
    const previous = document.activeElement;
    return () => {
      if (previous instanceof HTMLElement)
        previous.focus({ preventScroll: true });
    };
  }, []);
  useLayoutEffect(() => {
    body.current?.focus({ preventScroll: true });
  }, [step]);
  return (
    <div className="setup-overlay" data-testid="onboarding-wizard">
      <div
        ref={dialog}
        className="setup-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="setup-heading"
        onKeyDown={(e) => {
          if (e.defaultPrevented || !dialog.current?.contains(e.target as Node))
            return;
          if (e.key === "Escape") {
            e.stopPropagation();
            setup.cancel();
            onDismiss();
            return;
          }
          if (e.key !== "Tab") return;
          const controls = dialog.current.querySelectorAll<HTMLElement>(
            "button:enabled,input:enabled,select:enabled,a[href]",
          );
          const first = controls[0],
            last = controls[controls.length - 1];
          if (e.shiftKey && (e.target === first || e.target === body.current)) {
            e.preventDefault();
            last?.focus();
          } else if (!e.shiftKey && e.target === last) {
            e.preventDefault();
            first?.focus();
          }
        }}
      >
        <header>
          <TronMark />
          Tron setup<span>{step + 1} of 4</span>
          <button
            aria-label="Close setup"
            onClick={() => {
              setup.cancel();
              onDismiss();
            }}
          >
            <X size={17} />
          </button>
        </header>
        <div className="setup-track" aria-hidden>
          {steps.map((name, i) => (
            <i key={name} data-filled={i <= step} />
          ))}
        </div>
        <section
          ref={body}
          key={step}
          className="setup-step"
          tabIndex={-1}
          aria-labelledby="setup-heading"
        >
          <h2 id="setup-heading">{steps[step]}</h2>
          {step === 0 && (
            <>
              <p>
                Choose a theme for your terminal. You can change it anytime.
              </p>
              <div className="theme-grid">
                {themes.map(([id, label, Icon]) => (
                  <button
                    key={id}
                    data-testid={"onboarding-theme-" + id}
                    aria-pressed={theme === id}
                    onClick={() => setTheme(id)}
                  >
                    <div className={"theme-sample theme-" + id} aria-hidden>
                      <b />
                      <code>
                        ❯ git status
                        <br />
                        <span>On branch main</span>
                        <br />❯ <i />
                      </code>
                    </div>
                    <span>
                      <Icon size={15} />
                      {label}
                      {id === theme && <Check size={15} />}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
          {step === 1 && (
            <>
              <p>
                Choose how you want to work. Both views share the same shell.
              </p>
              <div className="view-options">
                {views.map(([id, label, Icon, description]) => (
                  <button
                    data-testid={"onboarding-view-" + id}
                    key={id}
                    onClick={() => setViewMode(id)}
                    aria-pressed={viewMode === id}
                  >
                    <div className={"view-diagram " + id} aria-hidden>
                      <div>
                        ❯ <i />
                      </div>
                      <div>
                        <Bot size={15} />
                      </div>
                    </div>
                    <span>
                      <strong>
                        <Icon size={16} />
                        {label}
                      </strong>
                      {description}
                    </span>
                    {viewMode === id && <Check size={16} />}
                  </button>
                ))}
              </div>
            </>
          )}
          {step === 2 && (
            <>
              <ProviderSetup key={setup.draft.provider} setup={setup} wizard />
              {failed && (
                <small className="setup-error">
                  {providerIssue(setup.draft)
                    ? "No model validated yet"
                    : "Connection failed"}
                  . Retry the test or keep your current settings.
                </small>
              )}
            </>
          )}
          {step === 3 && (
            <>
              <p>Here are three shortcuts to get you started.</p>
              <div className="setup-summary">
                <Check size={17} />
                <span>
                  {theme} · {viewMode}
                </span>
                <b>{verified?.model || "AI settings unchanged"}</b>
              </div>
              <div className="setup-tips">
                <div>
                  <Command />
                  <span>Find commands, tabs and settings</span>
                  <kbd>{formatHotkey(hotkeys.commandPalette)}</kbd>
                </div>
                <div>
                  <Terminal />
                  <span>Send a command to the shell</span>
                  <kbd>{formatHotkey(hotkeys.modeCommand)}</kbd>
                </div>
                <div>
                  <Bot />
                  <span>Give the agent a task</span>
                  <kbd>{formatHotkey(hotkeys.modeAgent)}</kbd>
                </div>
              </div>
            </>
          )}
        </section>
        <footer className="setup-actions">
          <button
            disabled={step === 0}
            data-testid="onboarding-prev"
            onClick={() => {
              setup.cancel();
              setStep(step - 1);
            }}
          >
            <ChevronLeft size={15} />
            Back
          </button>
          <span style={{ flex: 1 }} />
          {step === 2 && !failed && (
            <button onClick={skip}>Skip for now</button>
          )}
          <button
            data-testid="onboarding-next"
            className="primary"
            disabled={step === 2 && (waiting || setup.scanning)}
            onClick={() => void next()}
          >
            {step === 3
              ? "Get Started"
              : step !== 2 || setup.status.kind === "verified"
                ? "Continue"
                : failed
                  ? "Skip for now"
                  : waiting
                    ? "Testing…"
                    : "Test & continue"}
            <ArrowRight size={15} />
          </button>
        </footer>
      </div>
    </div>
  );
}
