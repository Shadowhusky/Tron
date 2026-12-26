import { useEffect, useSyncExternalStore } from "react";
import { STORAGE_KEYS } from "../constants/storage";
import { appSessions, watchAppSessions } from "../services/appSessions";
import { memory } from "../services/memory";

/** Whoever comes with a phone for the first time came for what is open on the computer. Where that is more than one session, the list shows itself once. */
export function useFirstLook(isHidden: boolean, show: () => void) {
  const { length } = useSyncExternalStore(watchAppSessions, appSessions);
  useEffect(() => {
    if (!isHidden || !length || memory.get(STORAGE_KEYS.LOOKED_IN_APP)) return;
    memory.set(STORAGE_KEYS.LOOKED_IN_APP, "1");
    if (length > 1) show();
  }, [isHidden, length, show]);
}
