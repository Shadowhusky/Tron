import { lazy, memo, Suspense, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useLayout } from "../../contexts/LayoutContext";
import { keyboard, useKeyboard } from "../../hooks/useAppHeight";
import type { Tab } from "../../types";
import { onDemand } from "../../utils/onDemand";
import { layoutPanes, moveDivider, placeOf, replaceSizes, sheetLayout, toPixels, WHOLE, type PlacedDivider, type PlacedPane, type SheetLayout } from "../../utils/paneLayout";
import { Divider } from "../ui/Divider";
import { ErrorBoundary } from "../ui/ErrorBoundary";
import { Trouble } from "../ui/Trouble";
import BrowserPane from "./BrowserPane";
import TerminalPane from "./TerminalPane";

const CodeEditorPane = lazy(() => import("./CodeEditorPane"));
const SettingsPane = onDemand(() => import("../../features/settings/components/SettingsPane"));

const PaneTrouble = ({ retry }: { retry: () => void }) => (
  <div className="pane">
    <Trouble actions={[{ label: "Try again", run: retry }]}>This pane stopped working.</Trouble>
  </div>
);

const GAP = 8;
/** Below this a pane only has room for a box with one row. */
const SHORT = 360;

interface ContentProps {
  leaf: PlacedPane["leaf"];
  layout: SheetLayout;
  short: boolean;
  /** It reaches from the top of the workspace to the bottom, so it can stay put behind a keyboard. */
  tall: boolean;
  /** The keyboard leaves too little of it for anything but the sheet and one row to type in. */
  tight: boolean;
}

const Content = memo(function Content({ leaf, layout, short, tall, tight }: ContentProps) {
  switch (leaf.contentType) {
    case "browser":
      return <BrowserPane sessionId={leaf.sessionId} initialUrl={leaf.url || "https://www.google.com"} sourceSessionId={leaf.sourceSessionId} />;
    case "editor":
      return (
        <Suspense fallback={<div className="pane" />}>
          <CodeEditorPane sessionId={leaf.sessionId} filePath={leaf.editorPath ?? ""} sourceSessionId={leaf.sourceSessionId} />
        </Suspense>
      );
    case "settings":
      return (
        <Suspense fallback={<div className="pane" />}>
          <SettingsPane />
        </Suspense>
      );
    default:
      return <TerminalPane sessionId={leaf.sessionId} layout={layout} short={short} tall={tall} tight={tight} />;
  }
});

/** The size without a keyboard, so typing never changes the layout. */
function useSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => {
      const width = el.clientWidth;
      const height = Math.round(el.clientHeight + keyboard.get());
      setSize((was) => (was.width === width && was.height === height ? was : { width, height }));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [ref]);
  return size;
}

export function Panes({ tab }: { tab: Tab }) {
  const { updateSplitSizes, closed } = useLayout();
  const frame = useRef<HTMLDivElement>(null);
  const size = useSize(frame);
  const hiddenByKeys = useKeyboard();
  const [live, setLive] = useState<Pick<PlacedDivider, "path" | "sizes"> | null>(null);
  const moved = useRef<typeof live>(null);
  const held = useRef<PlacedDivider | null>(null);

  const { panes, dividers } = useMemo(
    () => layoutPanes(live ? replaceSizes(tab.root, live.path, live.sizes) : tab.root, GAP),
    [tab.root, live],
  );
  /** Closed a moment ago: out of sight, but in the same place and at the same size, so that it can come back. */
  const aside = useMemo(
    () => closed.flatMap(({ pane }) =>
      pane?.tabId === tab.id ? layoutPanes(pane.before, GAP).panes.filter(({ leaf }) => leaf.sessionId === pane.leaf.sessionId) : []),
    [closed, tab.id],
  );
  // Moving a terminal in the document redraws it, so the order never depends on the layout.
  const stable = useMemo(() => [...panes, ...aside].sort((a, b) => (a.leaf.sessionId < b.leaf.sessionId ? -1 : 1)), [panes, aside]);
  const full = tab.maximizedSessionId ?? null;

  const drag = (divider: PlacedDivider, delta: number) => {
    const { path, index, axis, sizes, span } = held.current ?? divider;
    const whole = toPixels(span, axis === "x" ? size.width : size.height);
    if (whole <= 0) return;
    moved.current = { path, sizes: moveDivider(sizes, index, delta / whole) };
    setLive(moved.current);
  };
  const letGo = () => {
    if (moved.current) updateSplitSizes(moved.current.path, moved.current.sizes);
    moved.current = held.current = null;
    setLive(null);
  };

  return (
    <div ref={frame} className="panes" data-split={panes.length > 1 || undefined}>
      {stable.map((placed) => {
        const { leaf, area, corner } = placed;
        const id = leaf.sessionId;
        const at = full === id ? WHOLE : area;
        const covered = (!!full && full !== id) || aside.includes(placed);
        const height = toPixels(at.height, size.height);
        const tall = at.height.pct === 100;
        return (
          <div
            key={id}
            className="pane-slot"
            style={placeOf(at)}
            data-pane-session={id}
            data-corner={(full ? full === id : corner) || undefined}
            data-full={full === id || undefined}
            data-covered={covered || undefined}
            data-resting={tab.activeSessionId !== id || undefined}
            inert={covered}
          >
            <ErrorBoundary name={`A ${leaf.contentType ?? "terminal"} pane`} fallback={(retry) => <PaneTrouble retry={retry} />}>
              <Content
                leaf={leaf}
                layout={sheetLayout(toPixels(at.width, size.width), height)}
                short={height > 0 && height < SHORT}
                tall={tall}
                tight={tall && hiddenByKeys > 0 && height - hiddenByKeys < SHORT}
              />
            </ErrorBoundary>
          </div>
        );
      })}
      {!full && dividers.map((divider) => (
        <Divider
          key={`${divider.path.join(".")}:${divider.index}`}
          axis={divider.axis}
          label="Resize panes"
          style={placeOf(divider.area)}
          onStart={() => { held.current = divider; }}
          onMove={(delta) => drag(divider, delta)}
          onEnd={letGo}
          onReset={() => updateSplitSizes(divider.path, divider.sizes.map(() => 100 / divider.sizes.length))}
        />
      ))}
    </div>
  );
}
