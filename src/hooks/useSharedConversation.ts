import { useContext, useEffect } from "react";
import { AgentContext } from "../contexts/AgentContext";
import { useLayout } from "../contexts/LayoutContext";
import { lookAgain, takeRows, tellStep } from "../features/changes/requests";
import { hostConversation, mirrorConversation, tellDevices, type Acts } from "../services/conversations";
import type { TerminalSession } from "../types";
import type { Conversation } from "../utils/conversation";
import { isElectronApp } from "../utils/platform";
import { useHandler } from "./useHandler";

/** A session has one conversation. The app keeps it, and devices that show the session see it and act in it. */
export function useSharedConversation(sessionId: string, session: TerminalSession | undefined, now: Conversation, acts: Acts) {
  const read = useHandler(() => now);
  const act = useHandler((name: keyof Acts, about: unknown): unknown => {
    if (!Object.hasOwn(acts, name)) throw new Error("The app cannot do that.");
    return acts[name](about as never);
  });
  useEffect(() => (isElectronApp() ? hostConversation(sessionId, { now: read, act }) : undefined), [sessionId, read, act]);
  useEffect(() => {
    if (isElectronApp()) tellDevices(sessionId);
  }, [sessionId, now]);

  const store = useContext(AgentContext)!;
  const isInApp = !!session?.inApp;
  useEffect(() => {
    if (!isInApp) return;
    let was: Conversation | undefined;
    return mirrorConversation(sessionId, (now) => {
      store.follow(sessionId, now);
      if (now.made !== was?.made) takeRows(now.made);
      // Files may be different after a step, and are after a request.
      if (was && was.thread.length !== now.thread.length) tellStep();
      if (was && (was.running !== now.running || was.made !== now.made)) lookAgain(sessionId);
      was = now;
    });
  }, [sessionId, isInApp, store]);

  const { updateSession } = useLayout();
  const takeModel = useHandler((model: Conversation["model"]) => updateSession(sessionId, { aiConfig: model }));
  const { mirror } = store.getSessionSnapshot(sessionId);
  useEffect(() => {
    if (mirror?.model.model) takeModel(mirror.model);
  }, [mirror?.model, takeModel]);
}
