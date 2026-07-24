import { useMemo, useState, type MouseEvent } from "react";
import type { DockPanelId, ShellShortcut, TrackedWindow } from "../../../types/shell";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";
import { ContextMenu, type ContextMenuItem } from "../../components/menus/ContextMenu";
import { Tooltip } from "../../components/menus/Tooltip";
import { groupApplicationsByIdentity } from "../../services/applications";
import { useShellStore } from "../../stores/shellStore";

const primaryEntries: Array<{ id: Exclude<DockPanelId, null>; label: string; icon: string; dockLabel?: string }> = [
  { id: "home", label: "Home", icon: "home" },
  { id: "apps", label: "Applications", icon: "apps", dockLabel: "Apps" },
  { id: "search", label: "Search", icon: "search" },
  { id: "switcher", label: "Open windows", icon: "windows", dockLabel: "Windows" },
  { id: "background", label: "System Activity", icon: "activity", dockLabel: "Activity" }
];

type RunningGroup = {
  key: string;
  applicationId: string | null;
  identityKey: string | null;
  applicationName: string;
  executablePath: string | null;
  iconDataUrl: string | null;
  windows: TrackedWindow[];
  shortcut: ShellShortcut | null;
  applicationType: "desktop" | "shell-system";
};
type DockMenu = { x: number; y: number; group: RunningGroup } | null;

export function Dock() {
  const snapshot = useShellStore(state => state.snapshot);
  const setActivePanel = useShellStore(state => state.setActivePanel);
  const launchShortcut = useShellStore(state => state.launchShortcut);
  const launchApplication = useShellStore(state => state.launchApplication);
  const setShortcutPinned = useShellStore(state => state.setShortcutPinned);
  const windowAction = useShellStore(state => state.windowAction);
  const launchingIds = useShellStore(state => state.launchingIds);
  const runShellAction = useShellStore(state => state.runShellAction);
  const setOpenFolder = useShellStore(state => state.setOpenFolder);
  const setFolderEditor = useShellStore(state => state.setFolderEditor);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [menu, setMenu] = useState<DockMenu>(null);

  const groups = useMemo(() => {
    if (!snapshot) return [];
    const { shortcuts, dock } = snapshot.state;
    const groupedWindows = new Map<string, TrackedWindow[]>();
    for (const item of snapshot.windows) {
      const key = item.identityKey ?? item.applicationId ?? item.executablePath ?? `${item.applicationName}:${item.processId}`;
      groupedWindows.set(key, [...(groupedWindows.get(key) ?? []), item]);
    }
    const result: RunningGroup[] = [];
    const consumed = new Set<string>();
    for (const shortcutId of dock.pinnedShortcutIds) {
      const shortcut = shortcuts.find(item => item.id === shortcutId);
      if (!shortcut || shortcut.hidden) continue;
      const appId = shortcut.targetBinding?.applicationId ?? null;
      const boundApplication = snapshot.applications.find(application => application.id === appId);
      const executablePath = shortcut.targetBinding?.resolvedPath ?? shortcut.executablePath ?? null;
      const match = Array.from(groupedWindows.entries()).find(([key, items]) => key === boundApplication?.identityKey || key === appId || items.some(item => executablePath && item.executablePath?.toLowerCase() === executablePath.toLowerCase()));
      if (shortcut.availability === "missing" && !match) continue;
      if (match) consumed.add(match[0]);
      result.push({
        key: `shortcut:${shortcut.id}`,
        applicationId: appId,
        identityKey: match?.[1][0]?.identityKey ?? null,
        applicationName: shortcut.name,
        executablePath,
        iconDataUrl: shortcut.id === "shell-settings" ? snapshot.shellApplication.iconDataUrl : shortcut.iconDataUrl ?? match?.[1][0]?.iconDataUrl ?? null,
        windows: match?.[1] ?? [],
        shortcut,
        applicationType: "desktop"
      });
    }
    for (const [key, items] of groupedWindows) {
      if (consumed.has(key)) continue;
      const first = items[0];
      result.push({ key: `running:${key}`, applicationId: first.applicationId, identityKey: first.identityKey, applicationName: first.applicationName, executablePath: first.executablePath, iconDataUrl: first.iconDataUrl, windows: items, shortcut: null, applicationType: "desktop" });
    }
    result.unshift({
      key: "system:atlas-shell",
      applicationId: snapshot.shellApplication.applicationId,
      identityKey: snapshot.shellApplication.identityKey,
      applicationName: snapshot.shellApplication.displayName,
      executablePath: snapshot.shellApplication.executablePath,
      iconDataUrl: snapshot.shellApplication.iconDataUrl,
      windows: [],
      shortcut: null,
      applicationType: "shell-system"
    });
    return result;
  }, [snapshot]);

  if (!snapshot) return null;
  const { dock, settings } = snapshot.state;
  const applicationsByIdentity = new Map(groupApplicationsByIdentity(snapshot.applications).map(application => [application.identityKey, application]));
  const activePanel = dock.activePanel;
  const togglePanel = (panel: Exclude<DockPanelId, null>) => void setActivePanel(panel === "home" ? null : activePanel === panel ? null : panel);

  const activateGroup = (group: RunningGroup) => {
    if (group.applicationType === "shell-system") { void runShellAction("showDesktop"); return; }
    if (group.windows.length > 1) { setPreviewKey(current => current === group.key ? null : group.key); return; }
    const running = group.windows[0];
    if (running) { void windowAction(running.handle, running.foreground && !running.minimized ? "minimize" : "activate"); return; }
    if (group.shortcut) void launchShortcut(group.shortcut.id);
    else if (group.applicationId) void launchApplication(group.applicationId);
  };

  const openAnother = (group: RunningGroup) => {
    if (group.applicationType === "shell-system") return;
    if (group.shortcut) void launchShortcut(group.shortcut.id);
    else if (group.applicationId) void launchApplication(group.applicationId);
  };

  const contextItems = (group: RunningGroup): ContextMenuItem[] => group.applicationType === "shell-system" ? [
    { id: "show-desktop", label: "Show Desktop", onSelect: () => void runShellAction("showDesktop") },
    { id: "settings", label: "Open Shell Settings", onSelect: () => void runShellAction("openSettings") },
    { id: "diagnostics", label: "Open Diagnostics", onSelect: () => void runShellAction("openDiagnostics") },
    { id: "restart-ui", label: "Restart Shell UI", onSelect: () => void runShellAction("restartUi") },
    { id: "return-windows", label: "Return to Windows", onSelect: () => void runShellAction("returnToWindows") },
    { id: "exit-shell", label: "Exit ATLAS Shell", danger: true, onSelect: () => void runShellAction("exit") }
  ] : [
    { id: "open", label: group.windows.length ? "Activate" : "Open", onSelect: () => activateGroup(group) },
    ...(group.shortcut || group.applicationId ? [{ id: "new", label: "New window", onSelect: () => openAnother(group) }] : []),
    ...(group.windows.length > 1 ? [{ id: "show", label: "Show windows", onSelect: () => setPreviewKey(group.key) }] : []),
    ...(group.shortcut ? [{ id: "pin", label: "Unpin from Dock", onSelect: () => void setShortcutPinned(group.shortcut!.id, false) }] : []),
    ...(group.windows.length === 1 ? [{ id: "close", label: "Close window", onSelect: () => void windowAction(group.windows[0].handle, "close") }] : []),
    ...(group.windows.length > 1 ? [{ id: "close-all", label: "Close all windows", onSelect: () => group.windows.forEach(item => void windowAction(item.handle, "close")) }] : []),
    ...(group.executablePath ? [{ id: "location", label: "Open file location", onSelect: () => void window.atlasShell.fileOperation({ type: "openInExplorer", path: group.executablePath! }) }] : [])
  ];

  return (
    <nav className={`dock dock--${settings.dockAlignment} dock--${settings.dockSize} ${settings.showDockLabels ? "dock--labels" : ""}`} aria-label="Shell taskbar" onClick={() => menu && setMenu(null)}>
      <div className="dock__surface glass glass--level-2">
        <div className="dock__navigation">
          {primaryEntries.map(entry => (
            <Tooltip key={entry.id} label={entry.label}>
              <button className={`dock__item dock__item--navigation ${settings.showDockLabels ? "dock__item--labeled" : ""} ${activePanel === entry.id ? "dock__item--active" : ""}`} aria-label={entry.label} aria-pressed={activePanel === entry.id} onClick={() => togglePanel(entry.id)}>
                <span className={`dock__navigation-glyph dock__navigation-glyph--${entry.icon}`} aria-hidden="true" />
                {settings.showDockLabels ? <small>{entry.dockLabel ?? entry.label}</small> : null}
              </button>
            </Tooltip>
          ))}
        </div>
        <span className="dock__divider" />
        <div className="dock__running-apps">
          {groups.map(group => {
            const isShellSystem = group.applicationType === "shell-system";
            const active = group.windows.some(item => item.foreground) || (isShellSystem && activePanel === null);
            const minimized = group.windows.length > 0 && group.windows.every(item => item.minimized);
            const launching = launchingIds.includes(group.shortcut?.id ?? "") || launchingIds.includes(group.applicationId ?? "");
            const launchError = Boolean(group.shortcut?.lastLaunchError);
            return (
              <div className="dock-app" key={group.key}>
                <Tooltip label={isShellSystem ? `${group.applicationName} | System` : group.applicationName}>
                  <button
                    className={`dock__item dock__item--app ${isShellSystem ? "dock__item--shell-system" : ""} ${active ? "dock__item--foreground" : ""} ${group.windows.length || isShellSystem ? "dock__item--running" : ""} ${minimized ? "dock__item--minimized" : ""} ${launching ? "dock__item--launching" : ""} ${launchError ? "dock__item--error" : ""}`}
                    aria-label={group.applicationName}
                    onClick={event => { event.stopPropagation(); activateGroup(group); }}
                    onAuxClick={event => { if (event.button === 1) openAnother(group); }}
                    onContextMenu={(event: MouseEvent) => { event.preventDefault(); event.stopPropagation(); setMenu({ x: event.clientX, y: event.clientY, group }); }}
                  >
                    <span><ApplicationIcon src={group.iconDataUrl} name={group.applicationName} fallback={group.shortcut?.icon} /></span>
                    {group.windows.length || isShellSystem ? <i className="dock__running-indicator" data-count={Math.max(1, Math.min(group.windows.length, 3))} /> : null}
                    {isShellSystem ? <i className="dock__system-indicator" title="Shell system application">S</i> : null}
                    {launching ? <i className="dock__launch-progress" /> : null}
                  </button>
                </Tooltip>
                {previewKey === group.key && group.windows.length > 1 ? (
                  <div className="dock-preview glass glass--level-3">
                    <header><strong>{group.applicationName}</strong><button onClick={() => setPreviewKey(null)}>x</button></header>
                    {group.windows.map(item => <button key={item.handle} onClick={() => void windowAction(item.handle, "activate").then(() => setPreviewKey(null))}><span>{item.title}</span><small>{item.minimized ? "Minimized" : item.monitor}</small></button>)}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        {snapshot.state.folders.length ? (
          <>
            <span className="dock__divider" />
            <div className="dock__folder-stacks" aria-label="Application folders">
              {snapshot.state.folders.slice(0, 2).map(folder => {
                const folderShortcuts = folder.shortcutIds.map(id => snapshot.state.shortcuts.find(shortcut => shortcut.id === id)).filter(Boolean);
                const folderApplications = folder.applicationIdentityKeys.map(identityKey => applicationsByIdentity.get(identityKey)).filter(Boolean);
                const previews = [
                  ...folderShortcuts.map(shortcut => shortcut ? ({ id: `shortcut:${shortcut.id}`, name: shortcut.name, iconDataUrl: shortcut.iconDataUrl, fallback: shortcut.icon }) : null),
                  ...folderApplications.map(application => application ? ({ id: `application:${application.identityKey}`, name: application.displayName, iconDataUrl: application.iconDataUrl, fallback: undefined }) : null)
                ].filter(Boolean).slice(0, 4);
                return (
                  <Tooltip key={folder.id} label={`${folder.name} stack`}>
                    <button
                      className="dock__folder-stack"
                      aria-label={`Open ${folder.name} folder`}
                      onClick={() => {
                        void setActivePanel(null);
                        setOpenFolder(folder.id);
                      }}
                      onContextMenu={event => {
                        event.preventDefault();
                        event.stopPropagation();
                        setFolderEditor({ folderId: folder.id });
                      }}
                    >
                      <span className="dock__folder-stack-grid">
                        {previews.map(preview => preview ? <ApplicationIcon key={preview.id} src={preview.iconDataUrl} name={preview.name} fallback={preview.fallback} /> : null)}
                        {previews.length === 0 ? <i /> : null}
                      </span>
                    </button>
                  </Tooltip>
                );
              })}
            </div>
          </>
        ) : null}
        <span className="dock__divider" />
        <Tooltip label="PC controls">
          <button className="dock__quick" aria-label="PC controls" onClick={() => togglePanel("quick")}><span className="dock__control-glyph" aria-hidden="true" /><small>Controls</small></button>
        </Tooltip>
      </div>
      {menu ? <ContextMenu x={menu.x} y={menu.y} items={contextItems(menu.group)} onDismiss={() => setMenu(null)} /> : null}
    </nav>
  );
}
