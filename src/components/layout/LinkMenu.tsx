import { useEffect, useState } from "react";
import { Columns2, ExternalLink, PanelRight } from "lucide-react";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines } from "../../contexts/MachineContext";
import { useHandler } from "../../hooks/useHandler";
import { usePortForwards } from "../../hooks/usePortForwards";
import { ensureLocalForward, openUrlExternally } from "../../services/portForwards";
import { isOutOfReach, reach } from "../../services/reach";
import { parseLoopbackUrl, rewriteToForward } from "../../utils/portForward";
import { sayError } from "../../utils/sayError";
import { Menu, MenuItem, MenuNote, MenuRule } from "../ui/Menu";

interface ClickedLink {
  url: string;
  x: number;
  y: number;
  sessionId?: string;
}

function toast(message: string) {
  window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message } }));
}

/** What to do with a link clicked in a terminal or an answer. */
export function LinkMenu() {
  const { sessions, openBrowserTab, splitUserAction } = useLayout();
  const { machineOf } = useMachines();
  const [link, setLink] = useState<ClickedLink | null>(null);
  /** Where this device finds a page that only its own computer sees. Asked for at once, since a browser opens a tab only right after a press. */
  const [found, setFound] = useState<{ link: ClickedLink; address?: string; error?: string } | null>(null);

  useEffect(() => {
    const onClick = (e: Event) => {
      const { url, x = 0, y = 0, sessionId } = (e as CustomEvent).detail;
      if (!url) return;
      // The click that asked for the menu must finish first, or it closes it.
      requestAnimationFrame(() => setLink({ url, x, y, sessionId }));
    };
    window.addEventListener("tron:linkClicked", onClick);
    return () => window.removeEventListener("tron:linkClicked", onClick);
  }, []);

  const session = link?.sessionId ? sessions.get(link.sessionId) : undefined;
  const isAway = !!link && isOutOfReach(link.url, session);
  const find = useHandler((link: ClickedLink) => reach(link.url, session));
  useEffect(() => {
    if (!link || !isAway) return;
    let here = true;
    find(link).then((address) => here && setFound({ link, address }), (error: unknown) => here && setFound({ link, error: sayError(error) }));
    return () => void (here = false);
  }, [link, isAway, find]);
  const { address, error } = (found?.link === link && found) || {};

  // A localhost address printed over SSH belongs to that machine, so it opens through a port forward.
  const loopback = link && session?.sshProfileId && !isAway ? parseLoopbackUrl(link.url) : null;
  const forward = usePortForwards(link?.sessionId, !!loopback).find(
    (f) =>
      f.type === "local" &&
      f.status === "active" &&
      f.remotePort === loopback?.port &&
      f.remoteHost === loopback?.forwardHost,
  );

  const resolved = async (): Promise<string> => {
    const { url, sessionId } = link!;
    if (!sessionId || !loopback) return url;
    try {
      const rec = await ensureLocalForward(sessionId, loopback.port, loopback.forwardHost);
      if (rec.status === "active") return rewriteToForward(url, rec.localPort);
      toast(`Could not forward the port: ${rec.error}`);
    } catch (e) {
      toast(`Could not forward the port: ${sayError(e)}`);
    }
    return url;
  };

  const openOutside = () => {
    if (!isAway) return void resolved().then(openUrlExternally);
    if (address) return openUrlExternally(address);
    find(link!).then(openUrlExternally, (error: unknown) => toast(sayError(error)));
  };
  const from = loopback || isAway ? link?.sessionId : undefined;
  return (
    <Menu label="Link" point={link} onOpenChange={(open) => !open && setLink(null)}>
      <MenuNote>{link?.url}</MenuNote>
      {(loopback || isAway) && (
        <p className="menu-note" data-testid="link-forward-hint">
          {isAway
            ? (error ?? `Runs on ${machineOf(link.sessionId ?? "").name}. Tron opens it for this device only.`)
            : forward
              ? `Opens through 127.0.0.1:${forward.localPort}, already forwarded.`
              : `Opens through a forward of port ${loopback!.port}.`}
        </p>
      )}
      <MenuRule />
      <MenuItem icon={ExternalLink} onSelect={openOutside}>Open in browser</MenuItem>
      <MenuItem icon={PanelRight} onSelect={() => void resolved().then((url) => openBrowserTab(url, from))}>Open in Tron</MenuItem>
      <MenuItem icon={Columns2} onSelect={() => void resolved().then((url) => splitUserAction("horizontal", { kind: "browser", url, sourceSessionId: from }))}>
        Open beside this
      </MenuItem>
    </Menu>
  );
}
