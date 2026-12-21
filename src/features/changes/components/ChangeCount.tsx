import { useLayout } from "../../../contexts/LayoutContext";
import { leaves } from "../../../utils/machines";
import { lookAtFolder, useLookAgain, useSummary } from "../look";
import { sayAmount, sayFiles } from "../madeText";

/** How much changed since the last commit, at the end of the head. It opens the changes. */
export function ChangeCount({ sessionId, pressed, onPress }: { sessionId: string; pressed: boolean; onPress: () => void }) {
  const { tabs, activeTabId, sessions } = useLayout();
  const tab = tabs.find((t) => t.id === activeTabId);
  const seen = !!tab && leaves(tab.root).some((leaf) => leaf.sessionId === sessionId);
  const summary = useSummary(sessionId);
  useLookAgain(sessionId, seen, () => void lookAtFolder(sessionId), sessions.get(sessionId)?.cwd);

  if (!summary?.files || summary.unread) return null;
  const amount = sayAmount(summary) || sayFiles(summary.files);
  return (
    <button
      type="button"
      className="pane-count"
      data-testid="change-count"
      aria-pressed={pressed}
      aria-label={`Changes: ${sayFiles(summary.files)}, ${amount}`}
      title={pressed ? "Hide the changes" : "Show the changes"}
      onClick={onPress}
    >
      {amount}
    </button>
  );
}
