import { AnimatePresence } from "framer-motion";
import { useAgentContext } from "../../contexts/AgentContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines, useSessionNames } from "../../contexts/MachineContext";
import { dropCopyNotice, undoBringing, useCopyNotices } from "../../features/changes/copies";
import { ChecksNotice } from "../../features/checks/ChecksNotice";
import { useUnseenFailures } from "../../features/checks/useChecks";
import { useTronNotices } from "../../features/settings/useTronNotices";
import { panesOf, type Closed } from "../../utils/closedTabs";
import { Notice } from "./Notice";
import { Place, type WAYS } from "./noticePlace";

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
  const failures = useUnseenFailures(hidden);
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
          {failures.map((one) => <ChecksNotice key={one.sha + one.branch} followed={one} name={names.get(one.sessionId)} />)}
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
