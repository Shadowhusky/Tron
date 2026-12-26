import { useCallback, useEffect, useState } from "react";
import Modal from "../../../components/ui/Modal";

type Kept = Awaited<ReturnType<typeof window.electron.ipcRenderer.getPersistedHistoryStats>>;

function size(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export function Storage() {
  const [kept, setKept] = useState<Kept | null>(null);
  const [problem, setProblem] = useState("");
  const [asking, setAsking] = useState(false);

  const look = useCallback(
    () =>
      window.electron.ipcRenderer
        .getPersistedHistoryStats()
        .then(setKept, () => setProblem("Could not read what is saved.")),
    [],
  );
  useEffect(() => void look(), [look]);

  const clear = async () => {
    setAsking(false);
    try {
      await window.electron.ipcRenderer.clearAllPersistedHistory();
      setProblem("");
    } catch {
      setProblem("Could not delete it. Try again in a moment.");
    }
    await look();
  };

  const none = kept?.fileCount === 0;
  const again = () => (setProblem(""), void look());
  return (
    <>
      <div className="setting">
        <span className="setting-text">
          <b>Terminal history</b>
          <small role="status" data-testid="history-stats" data-failed={!!problem || undefined}>
            {problem ||
              (!kept ? ""
              : none ? "Nothing is saved."
              : `What ${kept.fileCount === 1 ? "1 session" : `${kept.fileCount} sessions`} printed, ${size(kept.totalBytes)}.`)}
          </small>
        </span>
        {problem && !kept ? (
          <button type="button" className="button" onClick={again}>Try again</button>
        ) : (
          <button type="button" className="button" data-testid="clear-history" disabled={!kept || none} onClick={() => setAsking(true)}>Delete</button>
        )}
      </div>
      <Modal
        show={asking}
        onClose={() => setAsking(false)}
        title="Delete all terminal history?"
        description="This permanently deletes what your sessions printed. Active sessions are not affected."
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setAsking(false) },
          { label: "Delete", type: "danger", testId: "confirm-clear-history", onClick: () => void clear() },
        ]}
      />
    </>
  );
}
