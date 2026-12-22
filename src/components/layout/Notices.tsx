import type { ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import { useAgentContext } from "../../contexts/AgentContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines, useSessionNames } from "../../contexts/MachineContext";
import { dropCopyNotice, undoBringing, useCopyNotices } from "../../features/changes/copies";
import { useTronNotices } from "../../features/settings/useTronNotices";
import type { LineColour } from "../../types";
import { panesOf, type Closed } from "../../utils/closedTabs";
import { spring } from "../../utils/motion";

interface NoticeProps {
  name: string;
  text: string;
  colour?: LineColour;
  kind: string;
  onOpen?: () => void;
  onDismiss: () => void;
  counts?: boolean;
  children?: ReactNode;
}

function Notice({ name, text, colour, kind, onOpen, onDismiss, counts, children }: NoticeProps) {
  const Body = onOpen ? "button" : "div";
  return (
    <motion.div
      layout="position"
      initial={{ opacity: 0, x: 28 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 28 }}
      transition={spring}
      className="notice"
      data-line={colour}
      data-kind={kind}
      // A press here leaves the keys where somebody is typing.
      onMouseDown={(e) => e.preventDefault()}
    >
      <Body {...(onOpen && { type: "button", onClick: onOpen })}>
        <i className="dot" aria-hidden />
        <span>
          <b>{name}</b>
          <small aria-live={counts ? "off" : undefined}>{text}</small>
        </span>
      </Body>
      {children}
      <button type="button" className="icon-button" aria-label="Dismiss" onClick={onDismiss}>
        <X />
      </button>
    </motion.div>
  );
}

/** What finished, failed or waits for you in a session you cannot see, and what you closed a moment ago. */
export function Notices({ hidden }: { hidden: Set<string> }) {
  const { revealSession, closed, bringBack, letGo } = useLayout();
  const { machineOf } = useMachines();
  const { crossTabNotifications, dismissNotification } = useAgentContext();
  const names = useSessionNames();
  const own = useTronNotices();
  const copies = useCopyNotices();
  const nameOf = (item: Closed) => (item.tabs.length > 1 ? `${item.tabs.length} sessions` : names.get(panesOf(item)[0].sessionId) || "Session");

  return (
    <div className="notices" role="status">
      <AnimatePresence initial={false}>
        {crossTabNotifications
          .filter((n) => !hidden.has(n.sessionId))
          .map((n) => {
            const machine = machineOf(n.sessionId);
            return (
              <Notice
                key={n.id}
                name={names.get(n.sessionId) ?? machine.name}
                text={n.message}
                colour={n.kind === "failed" ? undefined : machine.colour}
                kind={n.kind}
                onOpen={() => {
                  revealSession(n.sessionId);
                  dismissNotification(n.id);
                }}
                onDismiss={() => dismissNotification(n.id)}
              />
            );
          })}
        {own.map(({ id, action, ...notice }) => (
          <Notice key={id} {...notice}>
            {action && <button type="button" className="button" data-kind="ghost" onClick={action.run}>{action.label}</button>}
          </Notice>
        ))}
        {closed.map((item) => (
          <Notice key={item.id} name={nameOf(item)} text="Closed" kind="closed" onDismiss={() => void letGo(item.id)}>
            <button type="button" className="button" data-kind="ghost" onClick={() => void bringBack(item.id)}>Bring back</button>
          </Notice>
        ))}
        {copies.map((notice) => (
          <Notice key={notice.id} name={notice.name} text={notice.text} colour={machineOf(notice.sessionId).colour} kind={notice.kind} onDismiss={() => dropCopyNotice(notice.id)}>
            {notice.kind === "brought" && <button type="button" className="button" data-kind="ghost" onClick={() => void undoBringing(notice.id)}>Undo</button>}
          </Notice>
        ))}
      </AnimatePresence>
    </div>
  );
}
