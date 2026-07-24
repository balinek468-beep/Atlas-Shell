import { useCallback, useEffect, useMemo } from "react";
import { ContextMenu, type ContextMenuItem } from "./components/menus/ContextMenu";
import { PanelErrorBoundary } from "./components/errors/PanelErrorBoundary";
import { BackgroundAppsPanel } from "./features/background/BackgroundAppsPanel";
import { Dock } from "./features/dock/Dock";
import { Desktop } from "./features/desktop/Desktop";
import { DevicesPanel } from "./features/devices/DevicesPanel";
import { LauncherPanel } from "./features/launcher/LauncherPanel";
import { ApplicationTargetDialog } from "./features/launcher/ApplicationTargetDialog";
import { MediaPanel } from "./features/media/MediaPanel";
import { NotificationCenter } from "./features/notifications/NotificationCenter";
import { QuickPanel } from "./features/quick-panel/QuickPanel";
import { SearchPanel } from "./features/search/SearchPanel";
import { SettingsPanel } from "./features/settings/SettingsPanel";
import { Wallpaper } from "./features/wallpaper/Wallpaper";
import { WindowSwitcher } from "./features/windows/WindowSwitcher";
import { useShellStore, selectVisibleShortcuts } from "./stores/shellStore";
import type { DockPanelId } from "../types/shell";

export function ShellRoot() {
  const snapshot = useShellStore((state) => state.snapshot);
  const toast = useShellStore((state) => state.toast);
  const selectedShortcutId = useShellStore((state) => state.selectedShortcutId);
  const contextMenu = useShellStore((state) => state.contextMenu);
  const setToast = useShellStore((state) => state.setToast);
  const setSelectedShortcut = useShellStore((state) => state.setSelectedShortcut);
  const setOpenFolder = useShellStore((state) => state.setOpenFolder);
  const setFolderEditor = useShellStore((state) => state.setFolderEditor);
  const setContextMenu = useShellStore((state) => state.setContextMenu);
  const setActivePanel = useShellStore((state) => state.setActivePanel);
  const launchShortcut = useShellStore((state) => state.launchShortcut);
  const locateExecutable = useShellStore((state) => state.locateExecutable);
  const setShortcutHidden = useShellStore((state) => state.setShortcutHidden);
  const setShortcutPinned = useShellStore((state) => state.setShortcutPinned);
  const renameShortcut = useShellStore((state) => state.renameShortcut);
  const resetLayout = useShellStore((state) => state.resetLayout);
  const returnToWindows = useShellStore((state) => state.returnToWindows);
  const openTargetDialog = useShellStore((state) => state.openTargetDialog);

  const state = snapshot!.state;
  const visibleShortcuts = useMemo(() => selectVisibleShortcuts(snapshot), [snapshot]);
  const activePanel = state.dock.activePanel;

  useEffect(() => {
    const root = document.documentElement;
    const settings = state.settings;
    root.dataset.profile = settings.performanceProfile;
    root.dataset.wallpaper = settings.wallpaperStyle;
    root.dataset.accent = settings.accentTone;
    root.dataset.surface = settings.surfaceStyle;
    root.dataset.cursor = settings.cursorStyle;
    root.dataset.layout = settings.desktopLayoutPreset;
    root.dataset.gridGuides = settings.gridGuideMode;
    root.dataset.dockStyle = settings.dockStyle;
    root.dataset.reduceMotion = String(settings.reduceMotion);
    root.dataset.reduceTransparency = String(settings.reduceTransparency);
    root.style.setProperty("--ambient-user-intensity", String(settings.ambientIntensity));
    root.style.setProperty("--glass-intensity", String(settings.glassIntensity));
    root.style.setProperty("--surface-opacity", String(settings.surfaceOpacity));
    root.style.setProperty("--desktop-dim", String(settings.desktopDimming));
    root.style.setProperty("--radius-scale", String(settings.cornerRadiusScale));
    root.style.setProperty("--icon-size", `${settings.iconSize}px`);
    root.style.setProperty("--text-scale", String(settings.textScale));
  }, [state.settings]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 3400);
    return () => window.clearTimeout(timeout);
  }, [setToast, toast]);

  const moveSelection = useCallback(
    (direction: "up" | "down" | "left" | "right") => {
      if (visibleShortcuts.length === 0) return;
      const current = visibleShortcuts.find((shortcut) => shortcut.id === selectedShortcutId) ?? visibleShortcuts[0];
      const horizontal = direction === "left" || direction === "right";
      const sign = direction === "right" || direction === "down" ? 1 : -1;
      const candidates = visibleShortcuts
        .filter((shortcut) => {
          if (horizontal) {
            return shortcut.position.row === current.position.row && (shortcut.position.column - current.position.column) * sign > 0;
          }
          return shortcut.position.column === current.position.column && (shortcut.position.row - current.position.row) * sign > 0;
        })
        .sort((left, right) => {
          const leftDistance = Math.abs(horizontal ? left.position.column - current.position.column : left.position.row - current.position.row);
          const rightDistance = Math.abs(horizontal ? right.position.column - current.position.column : right.position.row - current.position.row);
          return leftDistance - rightDistance;
        });

      if (candidates[0]) setSelectedShortcut(candidates[0].id);
    },
    [selectedShortcutId, setSelectedShortcut, visibleShortcuts]
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
        if (event.key === "Escape") {
          (event.target as HTMLElement).blur();
          if (activePanel) void setActivePanel(null);
          setOpenFolder(null);
          setFolderEditor(null);
          setContextMenu(null);
        }
        return;
      }
      if (event.key === "Escape") {
        if (activePanel) void setActivePanel(null);
        setOpenFolder(null);
        setFolderEditor(null);
        setContextMenu(null);
        return;
      }
      if (event.key === "Enter" && selectedShortcutId) {
        void launchShortcut(selectedShortcutId);
        return;
      }
      if (event.key === " " && event.ctrlKey) {
        event.preventDefault();
        void setActivePanel("search");
        return;
      }
      if (event.key === "ArrowUp" || event.key === "ArrowDown" || event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        moveSelection(event.key.replace("Arrow", "").toLowerCase() as "up" | "down" | "left" | "right");
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activePanel, launchShortcut, moveSelection, selectedShortcutId, setActivePanel, setContextMenu, setFolderEditor, setOpenFolder]);

  const shortcutMenuItems = useMemo<ContextMenuItem[]>(() => {
    if (contextMenu?.type !== "shortcut") return [];
    const shortcut = state.shortcuts.find((item) => item.id === contextMenu.shortcutId);
    if (!shortcut) return [];
    const isPinned = state.dock.pinnedShortcutIds.includes(shortcut.id);
    return [
      { id: "open", label: "Open", onSelect: () => void launchShortcut(shortcut.id) },
      ...(shortcut.kind === "app" ? [{ id: "change-target", label: "Change Target", onSelect: () => void openTargetDialog(shortcut.id) }] : []),
      ...(shortcut.kind === "app" ? [{ id: "locate", label: "Locate Executable", onSelect: () => void locateExecutable(shortcut.id) }] : []),
      ...(shortcut.id === "explorer" ? [{ id: "windows-explorer", label: "Open Windows File Explorer", onSelect: () => void window.atlasShell.fileOperation({ type: "openInExplorer", path: "C:\\" }) }] : []),
      { id: "pin", label: isPinned ? "Unpin from Dock" : "Pin to Dock", onSelect: () => void setShortcutPinned(shortcut.id, !isPinned) },
      {
        id: "rename",
        label: "Rename Shortcut",
        onSelect: () => {
          const nextName = window.prompt("Shortcut name", shortcut.name);
          if (nextName?.trim()) void renameShortcut(shortcut.id, nextName.trim());
        }
      },
      { id: "hide", label: "Hide from Desktop", onSelect: () => void setShortcutHidden(shortcut.id, true) }
    ];
  }, [contextMenu, launchShortcut, locateExecutable, openTargetDialog, renameShortcut, setShortcutHidden, setShortcutPinned, state.dock.pinnedShortcutIds, state.shortcuts]);

  const desktopMenuItems = useMemo<ContextMenuItem[]>(
    () => [
      { id: "folder", label: "New application folder", onSelect: () => setFolderEditor({}) },
      { id: "layout", label: "Reset Layout", onSelect: () => void resetLayout() },
      { id: "settings", label: "Shell Settings", onSelect: () => void setActivePanel("settings") },
      { id: "return", label: "Return to Windows", onSelect: () => void returnToWindows() }
    ],
    [resetLayout, returnToWindows, setActivePanel, setFolderEditor]
  );

  return (
    <main
      className="shell-root"
      data-cursor={state.settings.cursorStyle}
      data-wallpaper={state.settings.wallpaperStyle}
      data-geometry={state.settings.desktopGeometry}
      data-widget-style={state.settings.widgetStyle}
      data-widget-density={state.settings.widgetDensity}
      onContextMenu={(event) => event.preventDefault()}
    >
      <Wallpaper />
      <Desktop />
      <PanelErrorBoundary name="Shell taskbar"><Dock /></PanelErrorBoundary>
      <PanelErrorBoundary key={activePanel ?? "desktop"} name={activePanel ? `${activePanel} panel` : "Shell panel"}>
        <PanelLayer activePanel={activePanel} />
      </PanelErrorBoundary>
      {contextMenu ? (
        <ContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          items={contextMenu.type === "shortcut" ? shortcutMenuItems : desktopMenuItems}
          onDismiss={() => setContextMenu(null)}
        />
      ) : null}
      <ApplicationTargetDialog />
      {toast ? <div className="toast glass glass--level-3">{toast}</div> : null}
    </main>
  );
}

function PanelLayer({ activePanel }: { activePanel: DockPanelId }) {
  const setActivePanel = useShellStore((state) => state.setActivePanel);
  if (!activePanel || activePanel === "home") return null;
  return (
    <div
      className={`panel-layer panel-layer--${activePanel}`}
      aria-live="polite"
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) void setActivePanel(null);
      }}
    >
      {activePanel === "apps" ? <LauncherPanel /> : null}
      {activePanel === "search" ? <SearchPanel /> : null}
      {activePanel === "notifications" ? <NotificationCenter /> : null}
      {activePanel === "background" ? <BackgroundAppsPanel /> : null}
      {activePanel === "media" ? <MediaPanel /> : null}
      {activePanel === "devices" ? <DevicesPanel /> : null}
      {activePanel === "quick" ? <QuickPanel /> : null}
      {activePanel === "switcher" ? <WindowSwitcher /> : null}
      {activePanel === "settings" || activePanel === "atlas" || activePanel === "diagnostics" ? <SettingsPanel initialSection={activePanel === "atlas" ? "atlas" : activePanel === "diagnostics" ? "diagnostics" : undefined} /> : null}
    </div>
  );
}
