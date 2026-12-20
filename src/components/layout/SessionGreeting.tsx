import { useConfig } from "../../contexts/ConfigContext";
import { formatHotkey } from "../../hooks/useHotkey";
import { X } from "lucide-react";
import { version } from "../../../package.json";

export function SessionGreeting({
  split,
  toggle,
  dismiss,
}: {
  split: () => void;
  toggle: () => void;
  dismiss: () => void;
}) {
  const { hotkeys } = useConfig();
  const actions = [
    {
      label: "Command palette",
      shortcut: hotkeys.commandPalette,
      run: () => window.dispatchEvent(new Event("tron:openCommandPalette")),
    },
    { label: "Split pane", shortcut: hotkeys.splitHorizontal, run: split },
    { label: "Toggle agent", shortcut: hotkeys.toggleOverlay, run: toggle },
  ];
  return (
    <section className="session-greeting" aria-label="Session shortcuts">
      <div className="alpine">
        <div className="alpine-title">
          <svg
            viewBox="0 0 42 9"
            fill="currentColor"
            shapeRendering="crispEdges"
            role="img"
            aria-label="Tron"
          >
            <path d="M0 0h9v2H6v7H3V2H0z" />
            <path
              transform="translate(1 0)"
              fillRule="evenodd"
              d="M10 0h7v1h1v1h1v3h-1v1h-1v1h1v1h1v1h-3V8h-1V7h-1V6h-2v3h-2z M12 2v2h5V2z"
            />
            <path
              transform="translate(2 0)"
              fillRule="evenodd"
              d="M22 0h5v1h1v1h1v5h-1v1h-1v1h-5V8h-1V7h-1V2h1V1h1z M22 2v5h5V2z"
            />
            <path
              transform="translate(3 0)"
              d="M30 0h3v1h1v1h1v1h1v1h1V0h2v9h-2V8h-1V7h-1V6h-1V5h-1V4h-1v5h-2z"
            />
          </svg>
          <span>v{version}</span>
        </div>
        <button
          type="button"
          className="greeting-dismiss tool-icon"
          title="Dismiss greeting for this session"
          onClick={dismiss}
        >
          <X size={15} />
        </button>
      </div>
      <nav>
        {actions.map(({ label, shortcut, run }) => (
          <button key={label} onClick={run} type="button">
            {shortcut && <kbd>{formatHotkey(shortcut)}</kbd>}
            {label}
          </button>
        ))}
      </nav>
    </section>
  );
}
