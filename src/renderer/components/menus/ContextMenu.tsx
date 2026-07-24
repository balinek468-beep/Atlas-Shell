import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export type ContextMenuItem = {
  id: string;
  label: string;
  disabled?: boolean;
  danger?: boolean;
  detail?: string;
  separatorBefore?: boolean;
  onSelect: () => void;
};

type ContextMenuProps = {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onDismiss: () => void;
  footer?: ReactNode;
};

export function ContextMenu({ x, y, items, onDismiss, footer }: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState({ left: x, top: y, ready: false });

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!menu) return;
    const margin = 10;
    const rect = menu.getBoundingClientRect();
    const left = Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin));
    const top = Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin));
    setPosition({ left, top, ready: true });
    menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [items.length, x, y]);

  useEffect(() => {
    const dismissFromPointer = (event: PointerEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) onDismiss();
    };
    const dismissFromKeyboard = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") onDismiss();
    };
    window.addEventListener("pointerdown", dismissFromPointer);
    window.addEventListener("keydown", dismissFromKeyboard);
    window.addEventListener("blur", onDismiss);
    return () => {
      window.removeEventListener("pointerdown", dismissFromPointer);
      window.removeEventListener("keydown", dismissFromKeyboard);
      window.removeEventListener("blur", onDismiss);
    };
  }, [onDismiss]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const buttons = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    const currentIndex = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    buttons[(currentIndex + step + buttons.length) % buttons.length]?.focus();
  };

  return (
    <div
      ref={menuRef}
      className="context-menu glass glass--level-3"
      style={{ left: position.left, top: position.top, visibility: position.ready ? "visible" : "hidden" }}
      role="menu"
      onKeyDown={handleKeyDown}
    >
      {items.map((item) => (
        <button
          className={`${item.danger ? "is-danger" : ""} ${item.separatorBefore ? "has-separator" : ""}`}
          key={item.id}
          role="menuitem"
          disabled={item.disabled}
          onClick={() => {
            item.onSelect();
            onDismiss();
          }}
        >
          <span>{item.label}</span>
          {item.detail ? <small>{item.detail}</small> : null}
        </button>
      ))}
      {footer ? <div className="context-menu__footer">{footer}</div> : null}
    </div>
  );
}
