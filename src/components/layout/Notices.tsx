import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { useAgentContext } from "../../contexts/AgentContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines, useSessionNames } from "../../contexts/MachineContext";
import { spring } from "../../utils/motion";

/** Tells you when something finished, failed or waits for you in a session you cannot see. */
export function Notices({ hidden }: { hidden: Set<string> }) {
  const { revealSession } = useLayout();
  const { machineOf } = useMachines();
  const { crossTabNotifications, dismissNotification } = useAgentContext();
  const names = useSessionNames();

  return (
    <div className="notices" role="status">
      <AnimatePresence initial={false}>
        {crossTabNotifications
          .filter((n) => !hidden.has(n.sessionId))
          .map((n) => {
            const machine = machineOf(n.sessionId);
            return (
              <motion.div
                key={n.id}
                layout="position"
                initial={{ opacity: 0, x: 28 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 28 }}
                transition={spring}
                className="notice"
                data-line={n.kind === "failed" ? undefined : machine.colour}
                data-kind={n.kind}
              >
                <button
                  type="button"
                  onClick={() => {
                    revealSession(n.sessionId);
                    dismissNotification(n.id);
                  }}
                >
                  <i className="dot" aria-hidden />
                  <span>
                    <b>{names.get(n.sessionId) ?? machine.name}</b>
                    <small>{n.message}</small>
                  </span>
                </button>
                <button type="button" className="icon-button" aria-label="Dismiss" onClick={() => dismissNotification(n.id)}>
                  <X />
                </button>
              </motion.div>
            );
          })}
      </AnimatePresence>
    </div>
  );
}
