import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useMachines } from "../../contexts/MachineContext";
import { readSsh, readTron } from "../../features/connect/profiles";
import { usePointed } from "../../features/connect/usePointed";
import { useSlow } from "../../hooks/useSlow";
import { editSavedTabs, readSavedTabs } from "../../services/savedTabs";
import type { SyncTab } from "../../types";
import { assignColours, LOCAL_MACHINE, machineKey, PAGES, tabMachineKey } from "../../utils/machines";
import { isTouchDevice } from "../../utils/platform";
import { sayError } from "../../utils/sayError";
import { SavedTabRow } from "./SavedTabRow";

interface SavedTabListProps {
  onLoad: (saved: SyncTab) => Promise<void>;
}

/** What a machine was called while the session was open, once it is no longer saved. */
const titleOf = ({ sessions, name }: SyncTab, key: string) =>
  Object.values(sessions).find((s) => machineKey(s) === key)?.title ?? name;

const machineOfSaved = ({ tab, sessions }: SyncTab) => tabMachineKey(tab, new Map(Object.entries(sessions)));

export function SavedTabList({ onLoad }: SavedTabListProps) {
  const [saved, setSaved] = useState<SyncTab[] | null>(null);
  const [isUnread, setUnread] = useState(false);
  const slow = useSlow(!saved && !isUnread);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [profiles, setProfiles] = useState(new Map<string, string>());
  const [opening, setOpening] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const [now] = useState(Date.now);
  const { pointed, follow } = usePointed();
  const { machineOf, given } = useMachines();
  const list = useRef<HTMLUListElement>(null);

  const read = useCallback(() => void readSavedTabs().then((tabs) => setSaved(tabs.sort((a, b) => b.savedAt - a.savedAt)), () => setUnread(true)), []);
  useEffect(() => {
    read();
    // Until they are known, or without them, a machine is called what it was called then.
    void Promise.all([readSsh().catch(() => []), readTron().catch(() => [])]).then(([ssh, tron]) =>
      setProfiles(
        new Map([
          ...ssh.map((p) => [machineKey({ sshProfileId: p.id }), p.name || p.host] as const),
          ...tron.map((p) => [machineKey({ remoteUrl: p.url }), p.name] as const),
        ]),
      ),
    );
  }, [read]);
  const again = () => {
    setUnread(false);
    read();
  };

  const loaded = !!saved;
  useEffect(() => {
    if (loaded && !isTouchDevice()) list.current?.querySelector<HTMLElement>(".connect-pick")?.focus();
  }, [loaded]);

  const machines = useMemo(() => {
    const all = (saved ?? []).map((tab) => {
      const key = machineOfSaved(tab);
      const name =
        key === LOCAL_MACHINE ? machineOf("").name : key === PAGES ? "Pages" : profiles.get(key) ?? titleOf(tab, key);
      const kind = key === LOCAL_MACHINE ? "local" : key === PAGES ? "pages" : key.startsWith("ssh:") ? "ssh" : "remote";
      return { key, name, kind } as const;
    });
    const colours = assignColours(all, given);
    return new Map(all.map((m) => [m.key, { name: m.name, colour: colours[m.key] }]));
  }, [saved, profiles, machineOf, given]);

  const attempt = async (change: () => Promise<void>) => {
    setProblem("");
    try {
      await change();
    } catch (e) {
      setProblem(sayError(e));
    }
  };

  const open = (tab: SyncTab) => {
    if (opening) return;
    setOpening(tab.id);
    void attempt(() => onLoad(tab)).then(() => setOpening(null));
  };

  const rename = (tab: SyncTab, name: string) =>
    attempt(async () => {
      const named = (t: SyncTab) => (t.id === tab.id ? { ...t, name, tab: { ...t.tab, title: name, titleLocked: true } } : t);
      await editSavedTabs((all) => all.map(named));
      setSaved((all) => all && all.map(named));
    });

  const remove = (tab: SyncTab) =>
    attempt(async () => {
      await editSavedTabs((all) => all.filter((t) => t.id !== tab.id));
      setRemoved((ids) => new Set(ids).add(tab.id));
    });

  const undo = (tab: SyncTab) =>
    attempt(async () => {
      await editSavedTabs((all) => [...all.filter((t) => t.id !== tab.id), tab].sort((a, b) => a.savedAt - b.savedAt));
      setRemoved((ids) => new Set([...ids].filter((id) => id !== tab.id)));
    });

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (!step || (e.target as Element).matches("input")) return;
    e.preventDefault();
    const picks = [...list.current!.querySelectorAll<HTMLElement>(".connect-pick, .saved-undo")];
    const at = picks.findIndex((el) => el.closest("[data-key]")!.contains(e.target as Element));
    picks[at + step]?.focus();
  };

  return (
    <>
      <div className="saved-list">
        {isUnread ? (
          <div className="saved-none" role="alert">
            <p>Your saved sessions could not be read</p>
            <button type="button" className="button" onClick={again}>Try again</button>
          </div>
        ) : slow ? (
          <div className="saved-none" role="status" aria-label="Reading your saved sessions">
            <i className="spinner" aria-hidden />
          </div>
        ) : saved && !saved.length ? (
          <div className="saved-none">
            <p>Nothing saved yet</p>
            <p>
              {isTouchDevice() ? "Press and hold" : "Right-click"} a session in the sidebar and choose Save for later. Tron
              keeps its panes, their output and the conversation.
            </p>
          </div>
        ) : (
          <ul ref={list} {...follow} onKeyDown={onKeyDown}>
            {saved?.map((tab) => (
              <SavedTabRow
                key={tab.id}
                saved={tab}
                machine={machines.get(machineOfSaved(tab))!}
                now={now}
                here={pointed === tab.id}
                opening={opening === tab.id}
                removed={removed.has(tab.id)}
                onOpen={() => open(tab)}
                onRename={(name) => void rename(tab, name)}
                onRemove={() => remove(tab)}
                onUndo={() => undo(tab)}
              />
            ))}
          </ul>
        )}
      </div>
      <p className="saved-note" role="status" data-failed={!!problem || undefined}>{problem}</p>
    </>
  );
}
