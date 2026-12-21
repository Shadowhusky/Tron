import type { ComponentProps, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

interface TextFieldProps extends Omit<ComponentProps<"input">, "children"> {
  label: string;
  icon?: LucideIcon;
  /** Small buttons inside the box, at its right edge. */
  children?: ReactNode;
}

/** One solid box to type in. The label is read out, so say the same thing in text near it. */
export function TextField({ label, icon: Icon, className, children, ...input }: TextFieldProps) {
  return (
    <div className={`field ${className ?? ""}`}>
      {Icon && <Icon aria-hidden />}
      <input aria-label={label} autoComplete="off" autoCapitalize="off" spellCheck={false} {...input} />
      {children}
    </div>
  );
}
