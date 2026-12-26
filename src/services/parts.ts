import { isOutdated, renew } from "./program";

/** On a train a part may not arrive at once. */
const AGAIN_MS = [300, 1_000, 3_000];
async function patiently<T>(load: () => Promise<T>): Promise<T> {
  for (const wait of AGAIN_MS) {
    try {
      return await load();
    } catch {
      // After an update of Tron the parts of the old page are gone for good.
      if (isOutdated()) renew();
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return load();
}

/** Fetches a part of the page the first time it is needed. After a failure the next one who needs it tries again. */
export function fetchOnce<T>(load: () => Promise<T>) {
  let loading: Promise<T> | undefined;
  return () =>
    (loading ??= patiently(load).catch((error) => {
      loading = undefined;
      throw error;
    }));
}
