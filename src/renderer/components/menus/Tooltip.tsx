import type { PropsWithChildren } from "react";

export function Tooltip({ label, children }: PropsWithChildren<{ label: string }>) {
  return (
    <span className="tooltip">
      {children}
      <span className="tooltip__bubble" role="tooltip">
        {label}
      </span>
    </span>
  );
}
