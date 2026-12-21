import Modal from "../ui/Modal";
import type { SyncTab } from "../../types";
import { SavedTabList } from "./SavedTabList";

interface SavedTabsModalProps {
  show: boolean;
  /** Rejects with what to tell the person. */
  onLoad: (saved: SyncTab) => Promise<void>;
  onClose: () => void;
}

export default function SavedTabsModal({ show, onLoad, onClose }: SavedTabsModalProps) {
  return (
    <Modal
      show={show}
      onClose={onClose}
      title="Saved sessions"
      maxWidth="max-w-lg"
      buttons={[{ label: "Close", type: "ghost", onClick: onClose }]}
      testId="saved-tabs-modal"
    >
      <SavedTabList onLoad={onLoad} />
    </Modal>
  );
}
