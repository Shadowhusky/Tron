import { useEffect } from "react";
import Modal from "./Modal";
import { Trouble } from "./Trouble";

export interface NotThereProps {
  /** Whoever comes back to the part gets another try. */
  onGone: () => void;
  /** Both belong to the part that is missing. One that is `show`n is a dialog. */
  show?: boolean;
  onClose?: () => void;
}

/** Some browsers never ask again for a script that has failed once, but for a new page all of them do. */
const reload = () => location.reload();
const WORDS = "This part of Tron has not arrived. Check the connection, then reload.";

/** Stands where a part of the page could not be loaded. */
export function NotThere({ onGone, show, onClose }: NotThereProps) {
  useEffect(() => onGone, [onGone]);
  if (show !== undefined && onClose) {
    return (
      <Modal show={show} onClose={onClose} title="Not loaded" buttons={[{ label: "Close", type: "ghost", onClick: onClose }, { label: "Reload", type: "primary", onClick: reload }]}>
        <p>{WORDS}</p>
      </Modal>
    );
  }
  return (
    <div className="pane">
      <Trouble actions={[{ label: "Reload", run: reload }, ...(onClose ? [{ label: "Close", run: onClose }] : [])]}>{WORDS}</Trouble>
    </div>
  );
}
