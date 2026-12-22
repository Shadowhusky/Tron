import { useRef } from "react";
import { returnFocus } from "../services/keys";

/**
 * For a popover: what had the focus gets it back, also where the button that opened it never took it. A menu that was
 * asked for with the right button is `free`: the press itself has moved the focus already.
 */
export function useFocusReturn(onOpen?: (e: Event) => void, free = false) {
  const before = useRef<Element | null>(null);
  return {
    onOpenAutoFocus: (e: Event) => {
      before.current = free ? null : document.activeElement;
      onOpen?.(e);
    },
    onCloseAutoFocus: (e: Event) => {
      e.preventDefault();
      if (document.activeElement === document.body) returnFocus(before.current);
    },
  };
}
