import { useEffect, useState } from "react";
import { Columns2, ExternalLink, PanelRight } from "lucide-react";
import { useLayout } from "../../contexts/LayoutContext";
import { usePortForwards } from "../../hooks/usePortForwards";
import { ensureLocalForward, openUrlExternally } from "../../services/portForwards";
import { isElectronApp } from "../../utils/platform";
import { forwardOpensLocally, parseLoopbackUrl, rewriteToForward } from "../../utils/portForward";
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

function showInFolder(path: string) {
  const ipc = window.electron?.ipcRenderer;
  ipc?.invoke("shell.showItemInFolder", path)?.catch(() => ipc.invoke("shell.openPath", path)?.catch(() => {}));
}

/** What to do with a link clicked in a terminal or an answer. */
export function LinkMenu() {
  const { sessions, openBrowserTab, splitUserAction } = useLayout();
  const [link, setLink] = useState<ClickedLink | null>(null);

  useEffect(() => {
    const onClick = (e: Event) => {
      const { url, x = 0, y = 0, sessionId } = (e as CustomEvent).detail;
      if (!url) return;
      if (url.startsWith("file://")) return showInFolder(decodeURIComponent(url.replace(/^file:\/\//, "")));
      // The click that asked for the menu must finish first, or it closes it.
      requestAnimationFrame(() => setLink({ url, x, y, sessionId }));
    };
    window.addEventListener("tron:linkClicked", onClick);
    return () => window.removeEventListener("tron:linkClicked", onClick);
  }, []);

  // A localhost address printed over SSH belongs to that machine, so it opens through a port forward.
  const session = link?.sessionId ? sessions.get(link.sessionId) : undefined;
  const loopback = link && session?.sshProfileId ? parseLoopbackUrl(link.url) : null;
  const reachable =
    !!loopback &&
    forwardOpensLocally({
      isElectron: isElectronApp(),
      locationHostname: window.location.hostname,
      sessionRemote: !!session?.remoteUrl,
    });
  const forward = usePortForwards(link?.sessionId, !!loopback).find(
    (f) =>
      f.type === "local" &&
      f.status === "active" &&
      f.remotePort === loopback?.port &&
      f.remoteHost === loopback?.forwardHost,
  );

  const resolved = async (): Promise<string> => {
    const { url, sessionId } = link!;
    if (!sessionId || !loopback || !reachable) return url;
    try {
      const rec = await ensureLocalForward(sessionId, loopback.port, loopback.forwardHost);
      if (rec.status === "active") return rewriteToForward(url, rec.localPort);
      toast(`Could not forward the port: ${rec.error}`);
    } catch (e) {
      toast(`Could not forward the port: ${(e as Error).message}`);
    }
    return url;
  };

  return (
    <Menu label="Link" point={link} onOpenChange={(open) => !open && setLink(null)}>
      <MenuNote>{link?.url}</MenuNote>
      {loopback && (
        <p className="menu-note" data-testid="link-forward-hint">
          {!reachable
            ? "This address is on the SSH machine. Forwards open on the computer running Tron, not on this device."
            : forward
              ? `Opens through 127.0.0.1:${forward.localPort}, already forwarded.`
              : `Opens through a forward of port ${loopback.port}.`}
        </p>
      )}
      <MenuRule />
      <MenuItem icon={ExternalLink} onSelect={() => void resolved().then(openUrlExternally)}>Open in browser</MenuItem>
      <MenuItem icon={PanelRight} onSelect={() => void resolved().then((url) => openBrowserTab(url))}>Open in Tron</MenuItem>
      <MenuItem icon={Columns2} onSelect={() => void resolved().then((url) => splitUserAction("horizontal", { kind: "browser", url }))}>
        Open beside this
      </MenuItem>
    </Menu>
  );
}
