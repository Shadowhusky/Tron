import { useEffect, useState } from "react";
import { useConfig } from "../../contexts/ConfigContext";
import type { TronNotice } from "../settings/useTronNotices";
import { MANUAL_CHECK, restartsWhen, useUpdater, waitForAgents } from "./useUpdater";

export interface WhatIsNew {
  which: "next" | "this";
  /** The version that somebody had before. */
  had?: string;
}
/** Opens the dialog with what is new, in the version that is out or in this one. */
export const SHOW_UPDATE = "tron:showUpdate";
const showUpdate = (detail: WhatIsNew) => window.dispatchEvent(new CustomEvent(SHOW_UPDATE, { detail }));

const line = (version: string) => version.split(".").slice(0, 2).join(".");

/** What there is to say about versions. A dialog would take the keys from somebody who is typing, so it only opens when asked for. */
export function useUpdateNotices(): TronNotice[] {
  const { config, isLoaded, updateConfig } = useConfig();
  const { version, next, status, waitsFor, progress, failed, problem, reason, download, restart } = useUpdater();
  const [putOff, setPutOff] = useState("");
  const { configured, lastVersion } = config;

  useEffect(() => {
    const again = () => setPutOff("");
    window.addEventListener(MANUAL_CHECK, again);
    return () => window.removeEventListener(MANUAL_CHECK, again);
  }, []);

  // A new install has nothing to tell, and neither has a small update.
  const known = !!version && (!configured || (!!lastVersion && line(lastVersion) === line(version)));
  useEffect(() => {
    if (isLoaded && known && lastVersion !== version) updateConfig({ lastVersion: version });
  }, [isLoaded, known, lastVersion, version, updateConfig]);

  const notices: TronNotice[] = [];
  if (isLoaded && version && !known) {
    const told = () => updateConfig({ lastVersion: version });
    notices.push({
      id: "updated",
      name: `This is Tron ${version}`,
      text: "See what is new",
      kind: "update",
      onOpen: () => (told(), showUpdate({ which: "this", had: lastVersion })),
      onDismiss: told,
    });
  }

  const now = `${status} ${next}`;
  const own = { id: "update", kind: "update", onDismiss: () => (waitForAgents(false), setPutOff(now)) };
  const onOpen = () => showUpdate({ which: "next", had: version });
  if (waitsFor !== null) {
    notices.push({ ...own, name: `Tron ${next} is ready`, text: restartsWhen(waitsFor), onOpen, action: { label: "Now", run: restart } });
    return notices;
  }
  if (putOff === now) return notices;
  if (status === "available") {
    notices.push({ ...own, name: `Tron ${next} is out`, text: "See what is new", onOpen, action: { label: "Download", run: download } });
  } else if (status === "downloading") {
    const { percent = 0, total = 0 } = progress ?? {};
    const text = !total ? "Starting" : percent < 99.5 ? `${Math.round(percent)}% of ${Math.round(total / 1024 ** 2)} MB` : "Almost ready";
    notices.push({ ...own, name: `Downloading Tron ${next}`, text, counts: true });
  } else if (status === "downloaded") {
    notices.push({ ...own, name: `Tron ${next} is ready`, text: "Your sessions come back", onOpen, action: { label: "Restart", run: restart } });
  } else if (problem && failed !== "checking") {
    notices.push({ ...own, name: problem.replace(/\.$/, ""), text: reason, kind: "failed", action: { label: "Try again", run: download } });
  }
  return notices;
}
