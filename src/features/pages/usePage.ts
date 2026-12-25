import { useEffect, useRef, useState, type RefObject } from "react";
import { useLayout } from "../../contexts/LayoutContext";
import { useHandler } from "../../hooks/useHandler";
import type { TerminalSession } from "../../types";
import { httpFallback, normalizeBrowserInput } from "../../utils/browserUrl";
import { checkPage, type Outcome } from "./checkPage";
import { newSteps } from "./frameSteps";

/** Some pages never report that they are done. */
const SLOW_MS = 20_000;
const LOOK_MS = 400;
/** Browsers forget the oldest entries beyond this. */
const LONGEST_HISTORY = 50;

interface Visit {
  url: string;
  /** Tron chose https or http itself. */
  guessed: boolean;
}

interface Trail {
  visits: Visit[];
  at: number;
  /** Counts up with every load, so that the frame starts afresh. */
  load: number;
}

interface Steps {
  back: number;
  ahead: number;
  /** A step after going back, or beyond the longest history, does not show. Then only the first page is certain. */
  unsure?: boolean;
}

const NO_STEPS: Steps = { back: 0, ahead: 0 };

/** `source` is the session that it was opened from. */
export function usePage(sessionId: string, initialUrl: string, frame: RefObject<HTMLIFrameElement | null>, source?: TerminalSession) {
  const { setPaneUrl } = useLayout();
  const stepping = useRef(false);
  const [trail, setTrail] = useState<Trail>({
    visits: initialUrl ? [{ url: initialUrl, guessed: false }] : [],
    at: initialUrl ? 0 : -1,
    load: 0,
  });
  const [done, setDone] = useState<{ load: number; outcome: Outcome } | null>(null);
  const [slow, setSlow] = useState(-1);
  /** Steps taken inside the frame, by following links in the page. */
  const [inside, setInside] = useState<Steps & { load: number }>({ load: 0, ...NO_STEPS });

  const { visits, at, load } = trail;
  const visit = visits.at(at);
  const url = visit?.url ?? "";
  const guessed = !!visit?.guessed;
  const outcome = done?.load === load ? done.outcome : null;
  const steps = inside.load === load ? inside : NO_STEPS;
  const loading = !!url && (!outcome || outcome.is === "loading");

  const replace = (next: Visit) =>
    setTrail((t) => ({ visits: t.visits.map((v, i) => (i === t.at ? next : v)), at: t.at, load: t.load + 1 }));

  const check = useHandler((url: string, guessed: boolean) => checkPage(url, guessed, source));
  useEffect(() => {
    if (!url) return;
    let here = true;
    void check(url, guessed).then((result) => {
      if (!here) return;
      if (result.is === "retry") replace({ url: result.url, guessed: false });
      else setDone({ load, outcome: result });
    });
    return () => {
      here = false;
    };
  }, [url, guessed, load, check]);

  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setSlow(load), SLOW_MS);
    return () => clearTimeout(timer);
  }, [loading, load]);

  useEffect(() => {
    if (url) setPaneUrl(sessionId, url);
  }, [sessionId, url, setPaneUrl]);

  const count = (change: Steps) => setInside({ load, unsure: steps.unsure, ...change });

  // Steps the page takes without loading anything.
  useEffect(() => {
    if (outcome?.is !== "loaded") return;
    const timer = setInterval(() => {
      if (!frame.current || document.activeElement !== frame.current) return;
      const added = newSteps();
      if (added) count({ back: steps.back + added, ahead: 0 });
    }, LOOK_MS);
    return () => clearInterval(timer);
  });

  const onLoad = () => {
    const added = newSteps();
    if (outcome?.is !== "loaded") setDone({ load, outcome: { ...outcome, is: "loaded" } });
    else if (stepping.current) stepping.current = false;
    else {
      const hidden = !added && (steps.ahead > 0 || window.history.length >= LONGEST_HISTORY);
      count({ back: steps.back + added, ahead: 0, unsure: steps.unsure || hidden });
    }
  };

  const step = (by: 1 | -1) => {
    const left = by < 0 ? steps.back : steps.ahead;
    if (!left) return setTrail((t) => ({ ...t, at: by < 0 && steps.unsure ? t.at : t.at + by, load: t.load + 1 }));
    stepping.current = true;
    window.history.go(by);
    count({ back: steps.back + by, ahead: steps.ahead - by });
  };

  return {
    url,
    loading,
    outcome,
    slow: loading && slow === load,
    key: `${load} ${url}`,
    canBack: steps.back > 0 || !!steps.unsure || at > 0,
    canForward: steps.ahead > 0 || at < visits.length - 1,
    onLoad,
    back: () => step(-1),
    forward: () => step(1),
    reload: () => setTrail((t) => ({ ...t, load: t.load + 1 })),
    go: (text: string) => {
      const next = normalizeBrowserInput(text);
      setTrail((t) => ({
        visits: [...t.visits.slice(0, t.at + 1), { url: next.url, guessed: next.autoScheme }],
        at: t.at + 1,
        load: t.load + 1,
      }));
    },
    overHttp: () => replace({ url: httpFallback(url) ?? url, guessed: false }),
  };
}
