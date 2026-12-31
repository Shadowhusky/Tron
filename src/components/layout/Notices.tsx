import { AnimatePresence } from "framer-motion";
import { useAgentContext, useIsReading } from "../../contexts/AgentContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines, useSessionNames } from "../../contexts/MachineContext";
import { dropCopyNotice, undoBringing, useCopyNotices } from "../../features/changes/copies";
import { ChecksNotice } from "../../features/checks/ChecksNotice";
import { useHomeOffer } from "../../features/calls/useHomeOffer";
import { useUnseenFailures } from "../../features/checks/useChecks";
import { useTronNotices } from "../../features/settings/useTronNotices";
import { useTries } from "../../features/two/tries";
import { panesOf, type Closed } from "../../utils/closedTabs";
import { Notice } from "./Notice";
import { Place, type WAYS } from "./noticePlace";

interface NoticesProps {
  /** Sessions on screen need no notice. */
  hidden: Set<string>;
  /** Next to the sessions they are about, where they cover nothing, or over the sheets when there is no sidebar. */
  place: keyof typeof WAYS;
  /** A page like the settings is in front, and not a session. */
  overPage?: boolean;
}

/** What finished, failed or waits for you in a session you cannot see, and what you closed a moment ago. */
export function Notices({ hidden, place, overPage = false }: NoticesProps) {
  const { activeSessionId, revealSession, closed, bringBack, letGo } = useLayout();
  const { machineOf } = useMachines();
  const { crossTabNotifications, dismissNotification } = useAgentContext();
  const names = useSessionNames();
  const isReading = useIsReading(activeSessionId ?? "");
  const tries = useTries(activeSessionId ?? "");
  // An offer may lie on a terminal, but not on something to read.
  const own = useTronNotices(place === "sidebar" || !(overPage || isReading || tries));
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

/** In the list of sessions on a phone, where the offer covers nothing. */
export function HomeOffer({ onDone }: { onDone: () => void }) {
  const offer = useHomeOffer();
  return (
    <div className="notices" data-place="sidebar">
      <Place value="sidebar">
        {offer && (
          <Notice name={offer.name} text={offer.text} kind={offer.kind} onDismiss={offer.onDismiss}>
            <button type="button" className="button" data-kind="ghost" onClick={() => (onDone(), offer.action!.run())}>{offer.action!.label}</button>
          </Notice>
        )}
      </Place>
    </div>
  );
}
