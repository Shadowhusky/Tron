import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useConfig } from "../../../contexts/ConfigContext";
import { useLayout } from "../../../contexts/LayoutContext";
import { useInvalidateModels } from "../../../hooks/useModels";
import { aiService } from "../../../services/ai";
import { isSshOnly } from "../../../services/mode";
import type { AIConfig } from "../../../types";
import { fadeIn } from "../../../utils/motion";
import OnboardingWizard from "./OnboardingWizard";
import TutorialOverlay from "./TutorialOverlay";

interface OnboardingProps {
  /** The setup is open, so other dialogs wait their turn. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** First-run setup and the guided tour. Reopened with `tron:setup` and `tron:tutorial`. */
export function Onboarding({ open, onOpenChange }: OnboardingProps) {
  const { config, updateConfig } = useConfig();
  const { activeSessionId, sessions, updateSessionConfig } = useLayout();
  const invalidateModels = useInvalidateModels();
  const [touring, setTouring] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("skip-setup") === "true") updateConfig({ configured: true, tutorialCompleted: true });
    else if (params.get("setup") === "true") onOpenChange(true);
  }, [updateConfig, onOpenChange]);

  useEffect(() => {
    const setup = () => onOpenChange(true);
    const tour = () => setTouring(true);
    window.addEventListener("tron:setup", setup);
    window.addEventListener("tron:tutorial", tour);
    return () => {
      window.removeEventListener("tron:setup", setup);
      window.removeEventListener("tron:tutorial", tour);
    };
  }, [onOpenChange]);

  const finishSetup = (ai?: AIConfig) => {
    onOpenChange(false);
    if (!ai) return updateConfig({ tutorialCompleted: true, configured: true });
    const { provider, apiKey, baseUrl, model, cliMode } = ai;
    aiService.saveConfig(ai);
    updateConfig({
      tutorialCompleted: true,
      configured: true,
      ai,
      providerConfigs: { ...config.providerConfigs, [provider]: { apiKey, baseUrl, model, cliMode } },
    });
    // Other sessions keep the model that was chosen for them.
    if (activeSessionId && sessions.has(activeSessionId)) updateSessionConfig(activeSessionId, ai);
    invalidateModels();
  };

  const finishTour = () => {
    updateConfig({ tutorialCompleted: true });
    setTouring(false);
  };

  const tryIt = (prompt: string) => {
    if (!isSshOnly()) {
      window.dispatchEvent(new CustomEvent("tron:ask", { detail: { prompt } }));
      return;
    }
    window.dispatchEvent(new Event("tron:open-ssh-modal"));
    window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message: "Connect to a server first, then ask." } }));
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div key="setup" variants={fadeIn} initial="hidden" animate="visible" exit="exit">
          <OnboardingWizard onComplete={finishSetup} onDismiss={() => onOpenChange(false)} />
        </motion.div>
      )}
      {touring && (
        <motion.div key="tour" variants={fadeIn} initial="hidden" animate="visible" exit="exit">
          <TutorialOverlay onComplete={finishTour} onSkip={finishTour} onTestRun={tryIt} />
        </motion.div>
      )}
    </AnimatePresence>
  );
}
