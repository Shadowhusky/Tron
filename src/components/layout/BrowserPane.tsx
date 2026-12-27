import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, MousePointerClick } from "lucide-react";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { AddressField } from "../../features/pages/AddressField";
import { PointBox } from "../../features/pages/PointBox";
import { usePointing } from "../../features/pages/usePointing";
import { usePage } from "../../features/pages/usePage";
import { usePageColour } from "../../features/pages/usePageColour";
import { formatHotkey, useHotkey } from "../../hooks/useHotkey";
import { openUrlExternally } from "../../services/portForwards";
import { httpFallback } from "../../utils/browserUrl";
import { isElectronApp } from "../../utils/platform";
import { PaneHead } from "./PaneHead";

interface BrowserPaneProps {
  sessionId: string;
  initialUrl: string;
  /** Where it was opened from. */
  sourceSessionId?: string;
}

/** The address of a pane that was opened without one. It cannot be shown in a frame anyway. */
const NO_PAGE = "https://www.google.com";

export default function BrowserPane({ sessionId, initialUrl, sourceSessionId }: BrowserPaneProps) {
  const { sessions, activeSessionId, closePane, focusSession } = useLayout();
  const { hotkeys } = useConfig();
  const frame = useRef<HTMLIFrameElement>(null);
  const page = usePage(sessionId, initialUrl === NO_PAGE ? "" : initialUrl, frame, sessions.get(sourceSessionId ?? ""));
  const colour = usePageColour(sessionId);
  const [loads, setLoads] = useState(0);
  const words = useRef<HTMLTextAreaElement>(null);
  // The field may only come with the first place.
  const points = usePointing(sessionId, frame, loads, () => requestAnimationFrame(() => words.current?.focus()));
  const { url, outcome } = page;
  const address = (outcome && "address" in outcome && outcome.address) || url;
  /** In a browser only the pages that Tron brings there itself let it in. */
  const isPointable = isElectronApp() || address !== url;
  const canPoint = isPointable && outcome?.is === "loaded";
  useHotkey("pointAt", () => activeSessionId === sessionId && canPoint && points.toggle(), [activeSessionId, sessionId, canPoint]);
  useEffect(() => {
    const point = (e: Event) => (e as CustomEvent).detail?.sessionId === sessionId && canPoint && points.toggle();
    window.addEventListener("tron:point", point);
    return () => window.removeEventListener("tron:point", point);
  });

  // A click inside the page only reaches this window as the loss of its focus.
  useEffect(() => {
    const onBlur = () => {
      if (frame.current && document.activeElement === frame.current) focusSession(sessionId);
    };
    window.addEventListener("blur", onBlur);
    return () => window.removeEventListener("blur", onBlur);
  });

  const outside = isElectronApp() ? "Open in browser" : "Open in a new tab";
  const openOutside = () => openUrlExternally(address);
  const problem = outcome?.is === "failed" ? outcome.problem : null;

  const ways = [
    { is: "again", label: "Try again", run: page.reload },
    { is: "http", label: "Use http", run: page.overHttp },
    { is: "outside", label: outside, run: openOutside },
  ].filter(({ is }) => is !== "http" || problem?.best === "http" || !!httpFallback(url));

  return (
    <section
      className="pane page"
      data-line={colour}
      aria-label="Web page"
      onMouseDownCapture={() => focusSession(sessionId)}
    >
      <PaneHead
        sessionId={sessionId}
        onClose={() => void closePane(sessionId)}
        bar={
          <>
            <span className="page-steps">
              <button type="button" className="icon-button" aria-label="Back" title="Back" disabled={!page.canBack} onClick={page.back}>
                <ArrowLeft />
              </button>
              <button type="button" className="icon-button" aria-label="Forward" title="Forward" disabled={!page.canForward} onClick={page.forward}>
                <ArrowRight />
              </button>
            </span>
            <AddressField url={url} loading={page.loading} onGo={page.go} onReload={page.reload} />
          </>
        }
      >
        {isPointable && (
          <button type="button" className="icon-button" aria-label="Point at something" title={`Point at something and say what should change (${formatHotkey(hotkeys.pointAt)})`} aria-pressed={points.isOn} disabled={!canPoint} onClick={points.toggle}>
            <MousePointerClick />
          </button>
        )}
        <button type="button" className="icon-button" aria-label={outside} title={outside} disabled={!url} onClick={openOutside}>
          <ExternalLink />
        </button>
      </PaneHead>
      <div className="page-body">
        {!url && <p className="page-note">Type an address, like localhost:5173.</p>}
        {problem && (
          <div className="page-note" data-testid="browser-error" role="alert">
            <h3>{problem.title}</h3>
            <p>{problem.text}</p>
            <div>
              {ways.map(({ is, label, run }) => (
                <button key={is} type="button" className="button" data-kind={is === problem.best ? "primary" : undefined} onClick={run}>
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
        {outcome && !problem && (
          <iframe
            key={page.key}
            ref={frame}
            // Finds it among the frames of the window, see electron/ipc/pointer.ts.
            name={sessionId}
            src={address}
            title={url}
            data-loading={page.loading || undefined}
            onLoad={() => {
              page.onLoad();
              setLoads((n) => n + 1);
            }}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
            allow="clipboard-write"
          />
        )}
        {page.slow && (
          <div className="page-notice" role="status">
            <span>Still loading</span>
            <button type="button" className="button" data-kind="ghost" onClick={openOutside}>{outside}</button>
          </div>
        )}
      </div>
      {points.isOn && <PointBox points={points} source={sourceSessionId} field={words} />}
    </section>
  );
}
