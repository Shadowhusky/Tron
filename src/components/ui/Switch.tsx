import { useId, type ReactNode } from "react";

interface SwitchRowProps {
  label: string;
  note?: ReactNode;
  on: boolean;
  disabled?: boolean;
  testId?: string;
  onChange: (on: boolean) => void;
}

/** A setting that is on or off. The whole row is the switch. */
export function SwitchRow({ label, note, on, disabled, testId, onChange }: SwitchRowProps) {
  const id = useId();
  return (
    <button
      type="button"
      role="switch"
      className="setting"
      data-testid={testId}
      aria-checked={on}
      aria-labelledby={`${id}-label`}
      aria-describedby={note ? `${id}-note` : undefined}
      disabled={disabled}
      onClick={() => onChange(!on)}
    >
      <span className="setting-text">
        <b id={`${id}-label`}>{label}</b>
        {note && <small id={`${id}-note`}>{note}</small>}
      </span>
      <i className="switch" aria-hidden />
    </button>
  );
}
