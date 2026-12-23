import { useState, type DragEvent } from "react";

const holdsFiles = (e: { dataTransfer: DataTransfer | null }) => !!e.dataTransfer?.types.includes("Files");

/** Lets files be dropped on something, and says while one is held over it. What matches `except` has its own way with them. */
export function useFileDrop(take: (files: File[]) => void, except: string) {
  const [over, setOver] = useState(false);
  return {
    over,
    target: {
      onDragOver: (e: DragEvent) => {
        if (!holdsFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      },
      onDragEnter: (e: DragEvent) => setOver(holdsFiles(e) && !(e.target as Element).closest?.(except)),
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (e: DragEvent) => {
        setOver(false);
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        take([...e.dataTransfer.files]);
      },
    },
  };
}

/** A browser would open a file that is dropped beside everything that takes one, in the place of Tron. */
export function ignoreStrayDrops() {
  for (const type of ["dragover", "drop"] as const)
    window.addEventListener(type, (e) => {
      if (e.defaultPrevented || !holdsFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = "none";
    });
}
