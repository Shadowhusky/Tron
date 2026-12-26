import { memo, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import Modal from "../../components/ui/Modal";
import { useFocusReturn } from "../../hooks/useFocusReturn";
import { keepFocus } from "./Key";
import { useCurrentModel } from "./ModelMenu";
import { useSessionContext } from "./useSessionContext";
import { fadesOut } from "../../utils/glide";
import { sayError } from "../../utils/sayError";

const SHOWN = 50_000;
const AROUND = 2 * Math.PI * 6;

interface ContextRingProps {
  sessionId: string;
  /** It keeps counting and summarising while something else has its place. */
  hidden: boolean;
  onModel: () => void;
  onNew: () => void;
}

/** How much of what the model can take in is used, and what that is. */
export const ContextRing = memo(function ContextRing({ sessionId, hidden, onModel, onNew }: ContextRingProps) {
  const { models, label } = useCurrentModel(sessionId);
  const { percent, text, managed, summarising, summarise, look } = useSessionContext(sessionId, !hidden && models.length > 0);
  const [looking, setLooking] = useState(false);
  /** How shortening went. */
  const [said, setSaid] = useState("");
  const focus = useFocusReturn();
  if (hidden || managed || !models.length) return null;

  return (
    <>
      <Popover.Root onOpenChange={(open) => (setSaid(""), open && look())}>
        <Popover.Trigger asChild>
          <button type="button" className="context-ring" data-testid="context-ring" aria-label={`${percent}% of the context is used`} title="What the model can see" onPointerDown={keepFocus}>
            <svg viewBox="0 0 16 16" aria-hidden>
              <circle cx="8" cy="8" r="6" />
              <circle cx="8" cy="8" r="6" strokeDasharray={`${(AROUND * percent) / 100} ${AROUND}`} />
            </svg>
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content ref={fadesOut} side="top" align="end" sideOffset={8} collisionPadding={8} className="menu context-sheet tron-pop" aria-label="What the model can see" data-testid="context-sheet" {...focus}>
            <header>
              <b>What the model can see</b>
              <span>{percent}%</span>
            </header>
            <p role="status">{said || "The terminal and this conversation. It is shortened before it gets full."}</p>
            <Popover.Close asChild>
              <button type="button" className="menu-item" title={label} onClick={() => requestAnimationFrame(onModel)}>
                <span>Model</span>
                <small>{label}</small>
              </button>
            </Popover.Close>
            <Popover.Close asChild>
              <button type="button" className="menu-item" disabled={!text} onClick={() => setLooking(true)}>
                <span>Look at it</span>
              </button>
            </Popover.Close>
            <button
              type="button"
              className="menu-item"
              disabled={summarising}
              onClick={() =>
                summarise().then(
                  (left) => setSaid(`Shortened. It takes ${left}% now.`),
                  (e: unknown) => setSaid(`That did not work: ${sayError(e) || "the model did not answer"}`),
                )
              }
            >
              <span>Shorten it now</span>
              {summarising && <i className="spinner" />}
            </button>
            <Popover.Close asChild>
              <button type="button" className="menu-item" onClick={onNew}>
                <span>Start a new conversation</span>
              </button>
            </Popover.Close>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      <Modal show={looking} onClose={() => setLooking(false)} title="What the model can see" maxWidth="max-w-3xl" buttons={[{ label: "Done", type: "primary", onClick: () => setLooking(false) }]}>
        <pre className="context-text">{text.slice(-SHOWN)}</pre>
      </Modal>
    </>
  );
});
