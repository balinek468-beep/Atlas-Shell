import { useRef, useState, type CSSProperties, type DragEvent } from "react";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";
import { groupApplicationsByIdentity } from "../../services/applications";
import { useShellStore, selectVisibleShortcuts } from "../../stores/shellStore";
import { DesktopShortcut } from "./DesktopShortcut";

const metricsByDensity = {
  comfortable: { tileWidth: 128, tileHeight: 118, gap: 28 },
  standard: { tileWidth: 112, tileHeight: 106, gap: 22 },
  tight: { tileWidth: 98, tileHeight: 96, gap: 16 }
};

type GridItem = {
  id: string;
  type: "shortcut" | "folder";
  position: { column: number; row: number };
};

export function DesktopGrid({ editMode }: { editMode: boolean }) {
  const snapshot = useShellStore((state) => state.snapshot);
  const selectedShortcutId = useShellStore((state) => state.selectedShortcutId);
  const setSelectedShortcut = useShellStore((state) => state.setSelectedShortcut);
  const updateShortcutPosition = useShellStore((state) => state.updateShortcutPosition);
  const updateFolderPosition = useShellStore((state) => state.updateFolderPosition);
  const updateFolder = useShellStore((state) => state.updateFolder);
  const launchShortcut = useShellStore((state) => state.launchShortcut);
  const setContextMenu = useShellStore((state) => state.setContextMenu);
  const setOpenFolder = useShellStore((state) => state.setOpenFolder);
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropCell, setDropCell] = useState<{ column: number; row: number } | null>(null);
  const [folderTargetId, setFolderTargetId] = useState<string | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const springFolderRef = useRef<{ folderId: string; timeout: number } | null>(null);

  if (!snapshot) return null;
  const settings = snapshot.state.settings;
  const effectiveDensity = settings.desktopLayoutPreset === "focused"
    ? "comfortable"
    : settings.desktopLayoutPreset === "dense" ? "tight" : settings.gridDensity;
  const metrics = metricsByDensity[effectiveDensity];
  const folderedShortcutIds = new Set(snapshot.state.folders.flatMap(folder => folder.shortcutIds));
  const shortcuts = settings.showDesktopShortcuts
    ? selectVisibleShortcuts(snapshot).filter(shortcut => !folderedShortcutIds.has(shortcut.id))
    : [];
  const applicationsByIdentity = new Map(groupApplicationsByIdentity(snapshot.applications).map(application => [application.identityKey, application]));
  const rawGridItems: GridItem[] = [
    ...shortcuts.map(shortcut => ({ id: shortcut.id, type: "shortcut" as const, position: shortcut.position })),
    ...snapshot.state.folders.map(folder => ({ id: folder.id, type: "folder" as const, position: folder.position }))
  ];
  const occupiedCells = new Set<string>();
  const gridItems = rawGridItems.map(item => {
    let column = Math.max(0, item.position.column);
    let row = Math.max(0, item.position.row);
    while (occupiedCells.has(`${column}:${row}`)) {
      column++;
      if (column >= 8) { column = 0; row++; }
    }
    occupiedCells.add(`${column}:${row}`);
    return { ...item, position: { column, row } };
  });
  const displayPosition = new Map(gridItems.map(item => [item.id, item.position]));

  const applicationIconForShortcut = (shortcutId: string, currentIcon?: string) => {
    if (currentIcon) return currentIcon;
    if (shortcutId === "shell-settings") return snapshot.shellApplication.iconDataUrl ?? undefined;
    if (shortcutId === "explorer") {
      return snapshot.applications.find(application => /\\explorer\.exe$/i.test(application.executablePath ?? ""))?.iconDataUrl ?? undefined;
    }
    if (shortcutId === "windows-settings") {
      return snapshot.applications.find(application => /windows settings/i.test(application.displayName))?.iconDataUrl ?? undefined;
    }
    return undefined;
  };

  const cellFromEvent = (event: DragEvent<HTMLDivElement>) => {
    if (!gridRef.current) return null;
    const rect = gridRef.current.getBoundingClientRect();
    const stepX = metrics.tileWidth + metrics.gap;
    const stepY = metrics.tileHeight + metrics.gap;
    const columnCount = Math.max(1, Math.floor((rect.width + metrics.gap) / stepX));
    return {
      column: Math.max(0, Math.min(columnCount - 1, Math.floor((event.clientX - rect.left) / stepX))),
      row: Math.max(0, Math.min(16, Math.floor((event.clientY - rect.top) / stepY)))
    };
  };

  const moveItem = async (item: GridItem, position: { column: number; row: number }) => {
    if (item.type === "shortcut") await updateShortcutPosition(item.id, position);
    else await updateFolderPosition(item.id, position);
  };

  const handleDrop = async (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    const shortcutId = event.dataTransfer.getData("application/atlas-shortcut");
    const folderId = event.dataTransfer.getData("application/atlas-folder");
    const dragged = gridItems.find(item => item.id === (shortcutId || folderId));
    const targetCell = cellFromEvent(event);
    setDropCell(null);
    setDragging(null);
    if (!dragged || !targetCell) return;
    const occupant = gridItems.find(item => item.id !== dragged.id && item.position.column === targetCell.column && item.position.row === targetCell.row);
    if (occupant) await moveItem(occupant, dragged.position);
    await moveItem(dragged, targetCell);
  };

  const moveShortcutIntoFolder = async (folderId: string, shortcutId: string) => {
    for (const folder of snapshot.state.folders) {
      if (folder.id !== folderId && folder.shortcutIds.includes(shortcutId)) {
        await updateFolder(folder.id, folder.name, folder.applicationIdentityKeys, folder.shortcutIds.filter(id => id !== shortcutId));
      }
    }
    const target = snapshot.state.folders.find(folder => folder.id === folderId);
    if (!target) return;
    await updateFolder(target.id, target.name, target.applicationIdentityKeys, Array.from(new Set([...target.shortcutIds, shortcutId])));
    setFolderTargetId(null);
    setDragging(null);
  };
  const cancelSpringOpen = () => {
    if (!springFolderRef.current) return;
    window.clearTimeout(springFolderRef.current.timeout);
    springFolderRef.current = null;
  };
  const scheduleSpringOpen = (folderId: string) => {
    if (springFolderRef.current?.folderId === folderId) return;
    cancelSpringOpen();
    const timeout = window.setTimeout(() => {
      setOpenFolder(folderId);
      springFolderRef.current = null;
    }, 720);
    springFolderRef.current = { folderId, timeout };
  };

  return (
    <section
      className={`desktop-grid-shell desktop-grid-shell--${settings.desktopAlignment} ${editMode ? "desktop-grid-shell--editing" : ""}`}
      onContextMenu={(event) => {
        if (event.target === event.currentTarget) setContextMenu({ type: "desktop", x: event.clientX, y: event.clientY });
      }}
    >
      <div
        ref={gridRef}
        className={`desktop-grid ${dragging ? "is-dragging" : ""}`}
        style={{ "--tile-width": `${metrics.tileWidth}px`, "--tile-height": `${metrics.tileHeight}px`, "--tile-gap": `${metrics.gap}px` } as CSSProperties}
        onDragOver={(event) => {
          event.preventDefault();
          if (event.target === event.currentTarget || !(event.target as HTMLElement).closest(".desktop-shortcut--folder")) setDropCell(cellFromEvent(event));
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropCell(null);
        }}
        onDrop={(event) => void handleDrop(event)}
      >
        {dropCell ? <span className="desktop-grid__drop-cell" style={{ gridColumnStart: dropCell.column + 1, gridRowStart: dropCell.row + 1 }} /> : null}
        {shortcuts.map((shortcut) => (
          <DesktopShortcut
            key={shortcut.id}
            shortcut={{ ...shortcut, position: displayPosition.get(shortcut.id) ?? shortcut.position, iconDataUrl: applicationIconForShortcut(shortcut.id, shortcut.iconDataUrl) }}
            selected={shortcut.id === selectedShortcutId}
            editMode={editMode}
            onSelect={() => setSelectedShortcut(shortcut.id)}
            onLaunch={() => void launchShortcut(shortcut.id)}
            onDragStart={() => setDragging(`shortcut:${shortcut.id}`)}
            onDragEnd={() => { cancelSpringOpen(); setDragging(null); setDropCell(null); setFolderTargetId(null); }}
            onContextMenu={(event) => {
              event.stopPropagation();
              setSelectedShortcut(shortcut.id);
              setContextMenu({ type: "shortcut", shortcutId: shortcut.id, x: event.clientX, y: event.clientY });
            }}
          />
        ))}
        {snapshot.state.folders.map((folder) => {
          const shortcutItems = folder.shortcutIds
            .map(id => snapshot.state.shortcuts.find(shortcut => shortcut.id === id))
            .filter(Boolean);
          const applicationItems = folder.applicationIdentityKeys.map(identityKey => applicationsByIdentity.get(identityKey)).filter(Boolean);
          const previews = [
            ...shortcutItems.map(shortcut => shortcut ? ({ id: `shortcut:${shortcut.id}`, name: shortcut.name, iconDataUrl: applicationIconForShortcut(shortcut.id, shortcut.iconDataUrl), fallback: shortcut.icon }) : null),
            ...applicationItems.map(application => application ? ({ id: `application:${application.identityKey}`, name: application.displayName, iconDataUrl: application.iconDataUrl ?? undefined, fallback: undefined }) : null)
          ].filter(Boolean).slice(0, 4);
          const itemCount = shortcutItems.length + applicationItems.length;
          return (
            <button
              type="button"
              key={folder.id}
              className={`desktop-shortcut desktop-shortcut--folder ${editMode ? "desktop-shortcut--editing" : ""} ${folderTargetId === folder.id ? "is-folder-target" : ""}`}
              style={{ gridColumnStart: (displayPosition.get(folder.id)?.column ?? folder.position.column) + 1, gridRowStart: (displayPosition.get(folder.id)?.row ?? folder.position.row) + 1 }}
              draggable={editMode}
              onClick={() => setOpenFolder(folder.id)}
              onDragStart={(event) => {
                event.dataTransfer.setData("application/atlas-folder", folder.id);
                event.dataTransfer.effectAllowed = "move";
                setDragging(`folder:${folder.id}`);
              }}
              onDragEnd={() => { setDragging(null); setDropCell(null); setFolderTargetId(null); }}
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes("application/atlas-shortcut")) return;
                event.preventDefault();
                event.stopPropagation();
                setDropCell(null);
                setFolderTargetId(folder.id);
                scheduleSpringOpen(folder.id);
              }}
              onDragLeave={() => {
                cancelSpringOpen();
                setFolderTargetId(null);
              }}
              onDrop={(event) => {
                cancelSpringOpen();
                const shortcutId = event.dataTransfer.getData("application/atlas-shortcut");
                if (!shortcutId) return;
                event.preventDefault();
                event.stopPropagation();
                void moveShortcutIntoFolder(folder.id, shortcutId);
              }}
            >
              {editMode ? <span className="desktop-shortcut__move-handle" aria-hidden="true" /> : null}
              <span className="desktop-shortcut__icon phone-folder-icon">
                {previews.map(preview => preview ? (
                  <span key={preview.id}><ApplicationIcon src={preview.iconDataUrl} name={preview.name} fallback={preview.fallback} /></span>
                ) : null)}
                {previews.length === 0 ? <><i /><i /><i /><i /></> : null}
              </span>
              <span className="desktop-shortcut__name">{folder.name}</span>
              <span className="desktop-shortcut__status">{itemCount} {itemCount === 1 ? "app" : "apps"}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
