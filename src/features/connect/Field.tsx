import { useId, type ComponentProps, type ReactNode } from "react";
import type { Need } from "./draft";

interface FieldProps extends ComponentProps<"input"> {
  label: string;
  /** What a failed connection can point at. */
  need?: Need;
  /** The whole width of the form. */
  wide?: boolean;
  /** A quiet button beside the label. */
  aside?: ReactNode;
  /** A button inside the box. */
  children?: ReactNode;
}

export function Field({ label, need, wide, aside, children, ...input }: FieldProps) {
  const id = useId();
  return (
    <div className="connect-cell" data-wide={wide || undefined}>
      <p>
        <label htmlFor={id}>{label}</label>
        {aside}
      </p>
      <div className="field">
        <input id={id} data-need={need} autoComplete="off" autoCapitalize="off" spellCheck={false} {...input} />
        {children}
      </div>
    </div>
  );
}
