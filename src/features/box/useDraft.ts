import { useEffect, useState } from "react";
import { useHandler } from "../../hooks/useHandler";

const PAUSE = 300;

/** The text in the box. It is kept with the session, a moment after the last key. */
export function useDraft(saved: string | undefined, save: (text: string | undefined) => void) {
  const [text, setText] = useState(saved ?? "");
  const keep = useHandler(() => save(text || undefined));

  useEffect(() => {
    const timer = setTimeout(keep, PAUSE);
    return () => clearTimeout(timer);
  }, [text, keep]);

  useEffect(() => {
    window.addEventListener("pagehide", keep);
    return () => {
      window.removeEventListener("pagehide", keep);
      keep();
    };
  }, [keep]);

  return [text, setText] as const;
}
