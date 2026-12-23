import { createContext, useContext, type ReactNode } from "react";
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

/** In the sidebar they push what is above them up. In the corner they come in from the edge. */
const WAYS = {
  sidebar: { className: "reveal", initial: { height: 0, opacity: 0 }, animate: { height: "auto", opacity: 1 }, exit: { height: 0, opacity: 0 } },
  corner: { layout: "position", initial: { opacity: 0, x: 28 }, animate: { opacity: 1, x: 0 }, exit: { opacity: 0, x: 28 } },
} as const;
const Place = createContext<keyof typeof WAYS>("corner");

function Notice({ name, text, colour, kind, onOpen, onDismiss, counts, children }: NoticeProps) {
  const Body = onOpen ? "button" : "div";
  return (
    <motion.div {...WAYS[useContext(Place)]} transition={spring}>
      <div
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
      </div>
    </motion.div>
  );
}

interface NoticesProps {
  /** Sessions on screen need no notice. */
  hidden: Set<string>;
  /** Next to the sessions they are about, where they cover nothing, or over the sheets when there is no sidebar. */
  place: keyof typeof WAYS;
}

/** What finished, failed or waits for you in a session you cannot see, and what you closed a moment ago. */
export function Notices({ hidden, place }: NoticesProps) {
  const { revealSession, closed, bringBack, letGo } = useLayout();
  const { machineOf } = useMachines();
  const { crossTabNotifications, dismissNotification } = useAgentContext();
  const names = useSessionNames();
  const own = useTronNotices();
  const copies = useCopyNotices();
  const nameOf = (item: Closed) => (item.tabs.length > 1 ? `${item.tabs.length} sessions` : names.get(panesOf(item)[0].sessionId) || "Session");

  return (
    <div className="notices" role="status" data-place={place}>
      <Place value={place}>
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
      </Place>
    </div>
  );
}
