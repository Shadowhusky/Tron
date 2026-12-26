import { Suspense, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useConfig } from "../../../contexts/ConfigContext";
import { isSshOnly } from "../../../services/mode";
import { fadeIn } from "../../../utils/motion";
import { onDemand } from "../../../components/ui/onDemand";

const Setup = onDemand(() => import("./Setup").then((m) => ({ default: m.Setup })));
const TutorialOverlay = onDemand(() => import("./TutorialOverlay").then((m) => ({ default: m.TutorialOverlay })));

interface OnboardingProps {
  /** The setup is open, so other dialogs wait their turn. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** First-run setup and the guided tour. Reopened with `tron:setup` and `tron:tutorial`. */
export function Onboarding({ open, onOpenChange }: OnboardingProps) {
  const { updateConfig } = useConfig();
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

  const finishSetup = () => {
    onOpenChange(false);
    updateConfig({ tutorialCompleted: true, configured: true });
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
        <Suspense key="setup" fallback={null}>
          <Setup
            onDone={finishSetup}
            onTour={() => {
              finishSetup();
              setTouring(true);
            }}
            onTry={(prompt) => {
              finishSetup();
              tryIt(prompt);
            }}
          />
        </Suspense>
      )}
      {touring && (
        <motion.div key="tour" variants={fadeIn} initial="hidden" animate="visible" exit="exit">
          <Suspense fallback={null}>
            <TutorialOverlay onDone={finishTour} />
          </Suspense>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
