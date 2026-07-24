import type { MouseEvent } from "react";
import type { ShellShortcut } from "../../../types/shell";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";

type DesktopShortcutProps = {
  shortcut: ShellShortcut;
  selected: boolean;
  editMode: boolean;
  onSelect: () => void;
  onLaunch: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
  onContextMenu: (event: MouseEvent<HTMLButtonElement>) => void;
};

export function DesktopShortcut({ shortcut, selected, editMode, onSelect, onLaunch, onDragStart, onDragEnd, onContextMenu }: DesktopShortcutProps) {
  return (
    <button
      className={`desktop-shortcut ${selected ? "desktop-shortcut--selected" : ""} ${editMode ? "desktop-shortcut--editing" : ""} desktop-shortcut--${shortcut.availability}`}
      style={{ gridColumnStart: shortcut.position.column + 1, gridRowStart: shortcut.position.row + 1 }}
      draggable={editMode}
      aria-pressed={selected}
      aria-label={`${shortcut.name}${shortcut.availability === "missing" ? " unavailable" : ""}`}
      onClick={onSelect}
      onDoubleClick={onLaunch}
      onContextMenu={onContextMenu}
      onDragStart={(event) => {
        event.dataTransfer.setData("application/atlas-shortcut", shortcut.id);
        event.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={onDragEnd}
    >
      {editMode ? <span className="desktop-shortcut__move-handle" aria-hidden="true" /> : null}
      <span className="desktop-shortcut__icon"><ApplicationIcon src={shortcut.iconDataUrl} name={shortcut.name} fallback={shortcut.icon} /></span>
      <span className="desktop-shortcut__name">{shortcut.name}</span>
      <span className="desktop-shortcut__status">{shortcut.statusLabel ?? shortcut.availability}</span>
    </button>
  );
}
