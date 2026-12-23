/** Which icon the Dock has a picture of, and under which macOS it took it. */
export interface DockPicture {
  icon: string;
  macos: string;
}

/** What the Dock has now. Before 1.13.1 Tron left no note of that, so its picture may be of any icon. */
export function pictureInDock(noted: DockPicture | null, now: DockPicture, isNewHere: boolean): DockPicture {
  if (noted?.macos === now.macos) return noted;
  return noted || isNewHere ? now : { ...now, icon: "" };
}
