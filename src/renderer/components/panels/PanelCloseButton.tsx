import type { MouseEventHandler } from "react";

export function PanelCloseButton({ onClick, label = "Close panel" }: { onClick: MouseEventHandler<HTMLButtonElement>; label?: string }) {
  return (
    <button className="panel-close-button" aria-label={label} title={label} onClick={onClick}>
      <span aria-hidden="true" />
    </button>
  );
}
