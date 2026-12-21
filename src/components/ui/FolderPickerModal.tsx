import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { ArrowUp, ChevronRight } from "lucide-react";
import type { ResolvedTheme } from "../../contexts/ThemeContext";
import { useSlow } from "../../hooks/useSlow";
import { arrowFocus } from "../../utils/arrowFocus";
import { folderAbove, inOrder, lastPart, listingIssue, pathInside, type FolderEntry } from "../../utils/folderPath";
import { isTouchDevice } from "../../utils/platform";
import Modal from "./Modal";
import { TextField } from "./TextField";

interface FolderPickerModalProps {
  show: boolean;
  resolvedTheme?: ResolvedTheme;
  initialPath?: string;
  mode?: "directory" | "file";
  /** Whose folders to look through. Without it, the ones of the machine Tron runs on. */
  sessionId?: string;
  onSelect: (path: string) => void;
  onClose: () => void;
}

async function openFolder(path: string, sessionId?: string) {
  const ipc = window.electron?.ipcRenderer;
  let dirPath = path;
  if (path.startsWith("~")) {
    const { home } = (await ipc?.invoke("config.getSystemPaths")) ?? {};
    if (home) dirPath = path.replace("~", home);
  }
  const answer = await ipc?.invoke("file.listDir", { dirPath, ...(sessionId && { sessionId }) });
  if (!answer?.success) throw new Error(answer?.error ?? "");
  return { path: dirPath, entries: (answer.contents as FolderEntry[]).sort(inOrder) };
}

/** Looks through folders for one of them, or for a file. */
export default function FolderPickerModal({ show, initialPath = "~", mode = "directory", sessionId, onSelect, onClose }: FolderPickerModalProps) {
  const [wasShown, setWasShown] = useState(false);
  const [asked, setAsked] = useState(initialPath);
  const [typed, setTyped] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const cameFrom = useRef<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  if (show !== wasShown) {
    setWasShown(show);
    if (show) {
      setAsked(initialPath);
      setTyped(null);
      setFile(null);
    }
  }

  const { data, error, isFetching } = useQuery({
    queryKey: ["folder", sessionId ?? null, asked],
    queryFn: () => openFolder(asked, sessionId),
    enabled: show,
    staleTime: 0,
    retry: false,
    placeholderData: keepPreviousData,
  });
  const slow = useSlow(isFetching);
  const picksFile = mode === "file";
  const here = error ? asked : (data?.path ?? asked);
  const above = folderAbove(here);
  const entries = (data?.entries ?? []).filter((entry) => picksFile || entry.isDirectory);

  // The row somebody opened is gone, so the keyboard goes on in the list that took its place.
  useLayoutEffect(() => {
    const rows = list.current;
    if (!show || !rows) return;
    rows.scrollTop = 0;
    if (document.activeElement !== document.body && document.activeElement !== rows) return;
    const back = [...rows.querySelectorAll<HTMLElement>("button")].find((row) => row.dataset.name === cameFrom.current);
    (back ?? rows.querySelector<HTMLElement>("button") ?? rows).focus();
  }, [show, data?.path, error]);

  // The end of a long path says more than its beginning.
  const showEnd = () => field.current?.scrollTo({ left: field.current.scrollWidth });
  useLayoutEffect(() => {
    if (show && typed === null) showEnd();
  }, [show, here, typed]);

  const go = (path: string) => {
    cameFrom.current = path === above ? lastPart(here) : null;
    setAsked(path);
    setTyped(null);
    setFile(null);
  };
  const choose = (path: string) => {
    onSelect(path);
    onClose();
  };
  const press = ({ name, isDirectory }: FolderEntry) => {
    const path = pathInside(here, name);
    if (isDirectory) go(path);
    else if (path === file) choose(path);
    else setFile(path);
  };

  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    arrowFocus(e, "button");
    if (e.key === "ArrowRight") (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-folder]")?.click();
    if ((e.key === "ArrowLeft" || e.key === "Backspace") && above) go(above);
  };
  const onFieldKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      list.current?.querySelector<HTMLElement>("button")?.focus();
    }
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (typed?.trim()) go(typed.trim());
    else if (!picksFile && data && !error) choose(here);
  };

  const what = picksFile ? "file" : "folder";
  return (
    <Modal
      show={show}
      onClose={onClose}
      title={`Choose a ${what}`}
      maxWidth="max-w-md"
      zIndex="z-[200]"
      align="top"
      testId="folder-picker"
      buttons={[
        { label: "Cancel", type: "ghost", onClick: onClose },
        {
          label: `Use this ${what}`,
          type: "primary",
          disabled: picksFile ? !file : !data || !!error,
          onClick: () => choose(file ?? here),
        },
      ]}
    >
      <div className="folder-path">
        <button type="button" className="icon-button" aria-label="Folder above" title="Folder above" disabled={!above} onClick={() => above && go(above)}>
          <ArrowUp />
        </button>
        <TextField
          ref={field}
          label="Folder"
          className="flex-1"
          autoFocus={!isTouchDevice()}
          value={typed ?? here}
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={onFieldKey}
          onBlur={() => requestAnimationFrame(showEnd)}
        />
      </div>
      <div ref={list} className="folder-list" tabIndex={-1} aria-busy={slow} onKeyDown={onListKey}>
        {error ? (
          <p role="alert">{listingIssue(error.message)}</p>
        ) : (
          entries.map((entry) => (
            <button
              key={entry.name}
              type="button"
              className="menu-item"
              data-name={entry.name}
              data-folder={entry.isDirectory || undefined}
              aria-pressed={entry.isDirectory ? undefined : pathInside(here, entry.name) === file}
              onClick={() => press(entry)}
            >
              <span>{entry.name}</span>
              {entry.isDirectory && <ChevronRight aria-hidden />}
            </button>
          ))
        )}
        {data && !error && !entries.length && <p>{picksFile ? "Nothing in here." : "No folders in here."}</p>}
        {!data && !error && slow && <p>Loading</p>}
      </div>
    </Modal>
  );
}
