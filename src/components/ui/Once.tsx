import { Suspense, useState, type ReactNode } from "react";

/** Shows what it holds from the first time `when` is true, and keeps it so that it can close with its animation. */
export function Once({ when, children }: { when: boolean; children: ReactNode }) {
  const [seen, setSeen] = useState(when);
  if (when && !seen) setSeen(true);
  return seen ? <Suspense fallback={null}>{children}</Suspense> : null;
}
