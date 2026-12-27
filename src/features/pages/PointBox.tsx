import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown, Expand, X } from "lucide-react";
import { Menu, MenuItem } from "../../components/ui/Menu";
import { useLayout } from "../../contexts/LayoutContext";
import { tellSession } from "../../services/tellSession";
import { isTouchDevice } from "../../utils/platform";
import { composePointed } from "./pointed";
import { useHearers, type Hearer } from "./useHearers";
import type { usePointing } from "./usePointing";

interface PointBoxProps {
  points: ReturnType<typeof usePointing>;
  /** Where the page was opened from. */
  source?: string;
}

/** Under a page while somebody points at places in it. What is typed belongs to the last one, and the key sends all of them. */
export function PointBox({ points, source }: PointBoxProps) {
  const { revealSession, openSettingsTab } = useLayout();
  const hearers = useHearers(source);
  const [chosen, setChosen] = useState("");
  const [told, setTold] = useState<Hearer | null>(null);
  const [isTelling, setTelling] = useState(false);
  const isTouch = isTouchDevice();
  const { marks, times, words } = points;
  const field = useRef<HTMLTextAreaElement>(null);
  // The click went into the page, and what is typed next belongs here.
  useEffect(() => field.current?.focus(), [times]);
  const last = marks.at(-1);
  const to = hearers.find(({ sessionId }) => sessionId === chosen) ?? hearers.at(0);
  const isSaid = marks.some((mark) => mark !== last && mark.words) || !!words.trim();

  const send = async () => {
    if (!to) return openSettingsTab("models");
    if (to.needsYou) return revealSession(to.sessionId);
    if (!isSaid) return field.current?.focus();
    if (isTelling) return;
    setTelling(true);
    const isThere = await tellSession(to.sessionId, composePointed(await points.said()));
    setTelling(false);
    points.empty();
    if (isThere) setTold(to);
    else revealSession(to.sessionId);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const plain = !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey;
    if (e.key === "Escape") points.leave();
    else if (e.key === "Enter" && plain) void send();
    else if (!words && plain && (e.key === "ArrowUp" || e.key === "ArrowDown")) void points.wider(e.key === "ArrowUp" ? 1 : -1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  if (!last) {
    return (
      <section className="point-box" aria-label="Point at something">
        <p role="status">
          {told ? <><Check aria-hidden />{told.name} has it.</> : `${isTouch ? "Tap" : "Click"} what you mean.`}
          {told && <button type="button" className="text-button" onClick={() => revealSession(told.sessionId)}>Show</button>}
          <button type="button" className="text-button" onClick={points.leave}>Done</button>
        </p>
      </section>
    );
  }
  return (
    <section className="point-box" aria-label="Point at something">
      <ul>
        {marks.map((mark) => (
          <li key={mark.about.n}>
            <span className="point-chip" title={mark.about.tag}>
              <b>{mark.about.n}</b>
              <span>{mark.about.name}</span>
              {isTouch && mark === last && (
                <button type="button" aria-label={`Take in what is around ${mark.about.name}`} onClick={() => void points.wider(1)}>
                  <Expand />
                </button>
              )}
              <button type="button" aria-label={`Leave out ${mark.about.name}`} onClick={() => points.remove(mark.about.n)}>
                <X />
              </button>
            </span>
            {mark !== last && mark.words && <span className="point-words">{mark.words}</span>}
          </li>
        ))}
      </ul>
      <div className="point-row">
        <textarea
          ref={field}
          rows={1}
          aria-label={`What should change at ${last.about.name}`}
          placeholder={isSaid ? "Point at more, or send" : `What should change here?${isTouch ? "" : " ↑ takes in more"}`}
          value={words}
          onChange={(e) => points.setWords(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {hearers.length > 1 && (
          <Menu
            label="Who gets it"
            side="top"
            align="end"
            trigger={
              <button type="button" className="text-button point-to" title="Who gets it">
                <span>{to!.where}</span>
                <ChevronDown aria-hidden />
              </button>
            }
          >
            {hearers.map((one) => (
              <MenuItem key={one.sessionId} checked={one === to} onSelect={() => setChosen(one.sessionId)}>{`${one.name} in ${one.where}`}</MenuItem>
            ))}
          </Menu>
        )}
        <button type="button" className="button" data-kind={isSaid || to?.needsYou ? "primary" : undefined} disabled={isTelling} onClick={() => void send()}>
          <span>{!to ? "Add a model" : to.needsYou ? `${to.name} needs you` : `Tell ${to.name}`}</span>
        </button>
      </div>
    </section>
  );
}
