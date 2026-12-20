import { useCallback } from "react";
import { useLayout } from "../contexts/LayoutContext";
import { nearestPaneInDirection, type FocusDirection } from "../utils/paneNav";
import { useHotkey } from "./useHotkey";

const onScreen = (el: HTMLElement) =>
  !!el.dataset.paneSession && el.offsetWidth > 1 && el.offsetHeight > 1 && el.checkVisibility({ visibilityProperty: true });

/** Moves between the panes on screen with the arrow keys. */
export function usePaneFocus(): (direction: FocusDirection) => void {
  const { activeSessionId, focusSession } = useLayout();
  const focusPane = useCallback(
    (direction: FocusDirection) => {
      if (!activeSessionId) return;
      const panes = [...document.querySelectorAll<HTMLElement>("[data-pane-session]")].filter(onScreen);
      const boxes = panes.map((el) => {
        const { left, top, right, bottom } = el.getBoundingClientRect();
        return { sessionId: el.dataset.paneSession!, left, top, right, bottom };
      });
      const target = nearestPaneInDirection(activeSessionId, boxes, direction);
      if (!target) return;
      focusSession(target);
      panes
        .find((el) => el.dataset.paneSession === target)
        ?.querySelector<HTMLElement>(".xterm-helper-textarea")
        ?.focus();
    },
    [activeSessionId, focusSession],
  );
  useHotkey("focusPaneLeft", () => focusPane("left"), [focusPane]);
  useHotkey("focusPaneRight", () => focusPane("right"), [focusPane]);
  useHotkey("focusPaneUp", () => focusPane("up"), [focusPane]);
  useHotkey("focusPaneDown", () => focusPane("down"), [focusPane]);
  return focusPane;
}
