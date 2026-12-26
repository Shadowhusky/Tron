/** What a browser gives a page to keep things in. It takes `room` letters, and fails like Chromium beyond that. */
export function storageOf(room = Infinity) {
  const items = new Map<string, string>();
  const used = () => [...items].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    removeItem: (key: string) => void items.delete(key),
    setItem(key: string, value: string) {
      const before = items.get(key);
      items.set(key, String(value));
      if (used() <= room) return;
      if (before === undefined) items.delete(key);
      else items.set(key, before);
      throw new DOMException("exceeded the quota", "QuotaExceededError");
    },
  };
  // Object.keys lists what is stored.
  return new Proxy(storage, { ownKeys: () => [...items.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) });
}
