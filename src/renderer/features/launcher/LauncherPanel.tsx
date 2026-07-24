import { useEffect, useMemo, useRef, useState } from "react";
import { GlassButton } from "../../components/glass/GlassButton";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { PanelCloseButton } from "../../components/panels/PanelCloseButton";
import { useShellStore } from "../../stores/shellStore";
import { groupApplicationsByIdentity } from "../../services/applications";

type PowerAction = "signOut" | "restart" | "shutdown";

export function LauncherPanel() {
  const snapshot = useShellStore(state => state.snapshot);
  const launcherQuery = useShellStore(state => state.launcherQuery);
  const setLauncherQuery = useShellStore(state => state.setLauncherQuery);
  const launchShortcut = useShellStore(state => state.launchShortcut);
  const launchApplication = useShellStore(state => state.launchApplication);
  const openTargetDialog = useShellStore(state => state.openTargetDialog);
  const setActivePanel = useShellStore(state => state.setActivePanel);
  const refreshNative = useShellStore(state => state.refreshNative);
  const setToast = useShellStore(state => state.setToast);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [powerConfirmation, setPowerConfirmation] = useState<PowerAction | null>(null);

  useEffect(() => inputRef.current?.focus(), []);
  const results = useMemo(() => {
    if (!snapshot) return [];
    const query = launcherQuery.trim().toLowerCase();
    return groupApplicationsByIdentity(snapshot.applications)
      .filter(app => app.available && (!query || `${app.displayName} ${app.executablePath ?? ""} ${app.source}`.toLowerCase().includes(query)))
      .sort((left, right) => left.displayName.localeCompare(right.displayName, undefined, { numeric: true, sensitivity: "base" }));
  }, [launcherQuery, snapshot]);

  useEffect(() => setSelectedIndex(0), [launcherQuery]);
  if (!snapshot) return null;
  const pinned = snapshot.state.dock.pinnedShortcutIds.map(id => snapshot.state.shortcuts.find(item => item.id === id)).filter(Boolean);

  const executePower = async (action: "lock" | "sleep" | PowerAction) => {
    try { const result = await window.atlasShell.powerAction(action); setToast(result.message); setPowerConfirmation(null); }
    catch (error) { setToast(error instanceof Error ? error.message : String(error)); }
  };

  return (
    <>
      <GlassSurface level={2} className="launcher-panel panel-enter" role="dialog" ariaLabel="Application launcher">
        <div className="panel-heading">
          <div><p className="eyebrow">Start</p><h2>Applications</h2></div>
          <div className="button-row"><GlassButton tone="quiet" onClick={() => void refreshNative()}>Refresh index</GlassButton><PanelCloseButton onClick={() => void setActivePanel(null)} label="Close applications" /></div>
        </div>
        <input
          ref={inputRef}
          className="search-field"
          value={launcherQuery}
          placeholder={`Search ${snapshot.applications.length} installed applications`}
          onChange={event => setLauncherQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === "ArrowDown") { event.preventDefault(); setSelectedIndex(index => Math.min(results.length - 1, index + 1)); }
            if (event.key === "ArrowUp") { event.preventDefault(); setSelectedIndex(index => Math.max(0, index - 1)); }
            if (event.key === "Enter" && results[selectedIndex]) void launchApplication(results[selectedIndex].id);
          }}
        />
        <div className="launcher-body">
          <aside className="launcher-sidebar">
            <div className="launcher-section">
              <h3>Pinned</h3>
              <div className="launcher-grid">
                {pinned.map(shortcut => shortcut ? (
                  <button key={shortcut.id} onClick={() => void launchShortcut(shortcut.id)} onContextMenu={event => { event.preventDefault(); if (shortcut.kind === "app") void openTargetDialog(shortcut.id); }}>
                    <span><ApplicationIcon src={shortcut.iconDataUrl} name={shortcut.name} fallback={shortcut.icon} /></span><strong>{shortcut.name}</strong><small>{shortcut.statusLabel ?? shortcut.availability}</small>
                  </button>
                ) : null)}
              </div>
            </div>
            <div className="launcher-destinations">
              <button onClick={() => void window.atlasShell.openFileManager()}>ATLAS Files</button>
              <button onClick={() => void window.atlasShell.systemAction({ type: "openTool", tool: "taskManager" })}>Task Manager</button>
              <button onClick={() => void window.atlasShell.systemAction({ type: "openSettings", destination: "apps" })}>Windows Settings</button>
              <button onClick={() => void window.atlasShell.systemAction({ type: "openTool", tool: "storage" })}>Storage</button>
              <button onClick={() => void executePower("lock")}>Lock</button>
              <button onClick={() => void executePower("sleep")}>Sleep</button>
              <button onClick={() => setPowerConfirmation("signOut")}>Sign out</button>
              <button onClick={() => setPowerConfirmation("restart")}>Restart</button>
              <button onClick={() => setPowerConfirmation("shutdown")}>Shut down</button>
            </div>
          </aside>
          <div className="launcher-section launcher-section--grow">
            <h3>{launcherQuery ? `Search results (${results.length})` : `All applications (${results.length})`}</h3>
            <div className="app-list" role="listbox" aria-activedescendant={results[selectedIndex]?.id}>
              {results.map((application, index) => (
                <button id={application.id} key={application.id} className={selectedIndex === index ? "is-selected" : ""} onMouseEnter={() => setSelectedIndex(index)} onClick={() => void launchApplication(application.id)}>
                  <span className="app-list__icon"><ApplicationIcon src={application.iconDataUrl} name={application.displayName} /></span>
                  <span><strong>{application.displayName}</strong><small>{application.targetType === "packaged" ? "Packaged application" : application.executablePath ?? application.launchPath}</small></span>
                  <small>{application.source}</small>
                </button>
              ))}
              {results.length === 0 ? <p className="muted">No installed application matches this search.</p> : null}
            </div>
          </div>
        </div>
        <footer className="launcher-footer"><span>Open launcher: {snapshot.nativeHost.globalShortcuts.launcher ? "Ctrl + Alt + Space" : "global shortcut unavailable"}</span><span>Windows key interception remains disabled until it can be verified safely.</span></footer>
      </GlassSurface>
      {powerConfirmation ? (
        <div className="modal-backdrop">
          <GlassSurface level={3} className="confirm-dialog" role="alertdialog" ariaLabel={`Confirm ${powerConfirmation}`}>
            <p className="eyebrow">Power control</p><h2>Confirm {powerConfirmation === "signOut" ? "sign out" : powerConfirmation}</h2>
            <p>Unsaved work in other applications may be lost.</p>
            <div className="button-row"><GlassButton tone="quiet" onClick={() => setPowerConfirmation(null)}>Cancel</GlassButton><GlassButton tone="danger" onClick={() => void executePower(powerConfirmation)}>Confirm</GlassButton></div>
          </GlassSurface>
        </div>
      ) : null}
    </>
  );
}
