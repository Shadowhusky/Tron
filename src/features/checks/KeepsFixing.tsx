import { useEffect } from "react";
import type { Followed } from "../../../shared/checks.cjs";
import { useLayout } from "../../contexts/LayoutContext";
import { useFollowed } from "../../services/checks";
import { useFixChecks } from "./useChecks";

const AGAIN_MS = 3_000;

function HandsOn({ followed }: { followed: Followed }) {
  const { fixByItself } = useFixChecks(followed.sessionId);
  const { sha } = followed;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isGone = false;
    const go = async () => {
      if (isGone || (await fixByItself(followed).catch(() => false)) || isGone) return;
      timer = setTimeout(go, AGAIN_MS);
    };
    void go();
    return () => {
      isGone = true;
      clearTimeout(timer);
    };
    // Everybody hears anew of the same failure when it becomes news.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sha, fixByItself]);
  return null;
}

/** Gives an agent what has failed, where somebody wants that by itself until everything passes. Only for the sessions that live here. */
export function KeepsFixing() {
  const { sessions } = useLayout();
  const waiting = useFollowed().filter(({ sessionId, keeps, isOver, failed }) => {
    const session = sessions.get(sessionId);
    return !!keeps && isOver && failed.length > 0 && !!session && !session.inApp;
  });
  return waiting.map((one) => <HandsOn key={one.sha + one.branch} followed={one} />);
}
