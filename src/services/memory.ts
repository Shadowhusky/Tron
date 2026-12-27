/** Pictures of terminals. They are what fills a browser, and the first to go when something else needs the room. */
export const PICTURES = "tron:termSnapshot:";
const isPicture = (key: string) => key.startsWith(PICTURES);

/** One that keeps nothing for a page, as with cookies blocked, fails already when it is asked. A full one takes no more. */
function remembering(name: "localStorage" | "sessionStorage") {
  /** What the browser does not take lasts as long as the page. */
  const here = new Map<string, string>();
  const asked = <T>(act: (storage: Storage) => T) => {
    try {
      return act(globalThis[name]);
    } catch {
      return undefined;
    }
  };
  const takes = (key: string, value: string) => asked((storage) => (storage.setItem(key, value), true)) ?? false;
  const keys = () => [...new Set([...here.keys(), ...(asked((storage) => Object.keys(storage)) ?? [])])];
  const drop = (key: string) => {
    here.delete(key);
    asked((storage) => storage.removeItem(key));
  };
  return {
    keys,
    drop,
    get: (key: string) => here.get(key) ?? asked((storage) => storage.getItem(key)) ?? null,
    set(key: string, value: string) {
      here.delete(key);
      if (takes(key, value)) return;
      // After a restart an older one would be read as this one.
      drop(key);
      if (isPicture(key)) return;
      keys().filter(isPicture).forEach(drop);
      if (!takes(key, value)) here.set(key, value);
    },
  };
}

/** What this browser remembers for Tron. */
export const memory = remembering("localStorage");
/** What it remembers for this tab alone. */
export const tabMemory = remembering("sessionStorage");

/** Hears when another tab of this browser has changed it. */
export function onElsewhere(key: string, then: (value: string | null) => void) {
  const hear = (event: StorageEvent) => event.key === key && then(event.newValue);
  window.addEventListener("storage", hear);
  return () => window.removeEventListener("storage", hear);
}

/** A list that all tabs of this browser add to. */
export function storedList(key: string): string[] {
  try {
    const list = JSON.parse(memory.get(key) ?? "[]");
    return Array.isArray(list) ? list.filter((one) => typeof one === "string") : [];
  } catch {
    return [];
  }
}
