import { IPC } from "../../constants/ipc";
import { isOutOfReach, reach } from "../../services/reach";
import type { TerminalSession } from "../../types";
import { httpFallback, isMixedContentBlocked } from "../../utils/browserUrl";
import { isHere } from "../../utils/machines";
import { sayError } from "../../utils/sayError";

export interface Problem {
  title: string;
  text: string;
  /** What is most likely to help. */
  best: "again" | "http" | "outside";
}

/** `address`: where this device finds the page, when the page's own address means another computer. */
export type Outcome = { is: "loading"; address?: string } | { is: "loaded"; address?: string } | { is: "retry"; url: string } | { is: "failed"; problem: Problem };

type Probe =
  | { ok: true; embeddable: boolean; status: number }
  | { ok: false; kind: "not-found" | "refused" | "tls" | "http-only" | "timeout" | "error"; message: string };

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function problemOf(kind: string, url: string, message: string): Problem {
  const host = hostOf(url);
  switch (kind) {
    case "not-found":
      return { title: "Site not found", text: `Nothing is known under the name ${host}. Check the address.`, best: "again" };
    case "refused":
      return { title: `Nothing answers at ${host}`, text: "Start the server that should run there, then try again.", best: "again" };
    case "tls":
      return { title: "The certificate is not trusted", text: `Tron cannot tell whether this really is ${host}. Your browser can show you why.`, best: "outside" };
    case "http-only":
      return { title: `${host} does not use https`, text: "Open it over http instead. What you send there is not encrypted.", best: "http" };
    default:
      return { title: "This page could not be loaded", text: message, best: "again" };
  }
}

/** A frame stays blank when its page fails, so the page is fetched once beforehand to learn why. */
export async function checkPage(url: string, guessed: boolean, source?: TerminalSession): Promise<Outcome> {
  if (!isOutOfReach(url, source)) return check(url, guessed);
  // The computer that Tron runs on can try it itself.
  const tried = isHere(source) ? await check(url, guessed) : null;
  if (tried && tried.is !== "loading") return tried;
  return reach(url, source).then(
    (address) => ({ is: "loading", address }),
    (error: unknown) => ({ is: "failed", problem: { title: "This page could not be opened", text: sayError(error), best: "again" } }),
  );
}

async function check(url: string, guessed: boolean): Promise<Outcome> {
  if (isMixedContentBlocked(window.location.protocol, url))
    return {
      is: "failed",
      problem: {
        title: "This page is not encrypted",
        text: "Tron itself is open over https, so your browser does not show an http page inside it.",
        best: "outside",
      },
    };
  const probe: Probe | null = await window.electron.ipcRenderer.invoke(IPC.BROWSER_PROBE, url).catch(() => null);
  if (!probe || (!probe.ok && probe.kind === "timeout")) return { is: "loading" };
  if (probe.ok) {
    if (probe.embeddable) return { is: "loading" };
    const text = `${hostOf(url)} does not let its pages be shown inside another app.`;
    return { is: "failed", problem: { title: "This site only opens in a browser", text, best: "outside" } };
  }
  const http = httpFallback(url);
  if (guessed && http && ["refused", "tls", "http-only"].includes(probe.kind)) return { is: "retry", url: http };
  return { is: "failed", problem: problemOf(probe.kind, url, probe.message) };
}
