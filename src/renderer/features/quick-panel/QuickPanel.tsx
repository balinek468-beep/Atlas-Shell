import { useEffect, useState } from "react";
import { GlassButton } from "../../components/glass/GlassButton";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { PanelCloseButton } from "../../components/panels/PanelCloseButton";
import { useShellStore } from "../../stores/shellStore";
import { StorageCleanupDialog } from "../cleanup/StorageCleanupDialog";

const formatBytes = (bytes: number | null) => {
  if (bytes === null || !Number.isFinite(bytes)) return "Unavailable";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value >= 10 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
};

export function QuickPanel() {
  const snapshot = useShellStore(state => state.snapshot);
  const updateSettings = useShellStore(state => state.updateSettings);
  const setActivePanel = useShellStore(state => state.setActivePanel);
  const returnToWindows = useShellStore(state => state.returnToWindows);
  const setToast = useShellStore(state => state.setToast);
  const [volume, setVolume] = useState(snapshot?.systemControls?.volume ?? 0);
  const [cleanupOpen, setCleanupOpen] = useState(false);

  useEffect(() => setVolume(snapshot?.systemControls?.volume ?? 0), [snapshot?.systemControls?.volume]);
  if (!snapshot) return null;
  const controls = snapshot.systemControls;
  const settings = snapshot.state.settings;
  const memoryPercent = controls?.memoryTotalBytes ? Math.round((controls.memoryUsedBytes / controls.memoryTotalBytes) * 100) : 0;
  const driveUsedPercent = controls?.systemDriveTotalBytes && controls.systemDriveAvailableBytes !== null
    ? Math.round(((controls.systemDriveTotalBytes - controls.systemDriveAvailableBytes) / controls.systemDriveTotalBytes) * 100)
    : 0;

  const systemAction = async (action: Parameters<typeof window.atlasShell.systemAction>[0]) => {
    try { const result = await window.atlasShell.systemAction(action); setToast(result.message); }
    catch (error) { setToast(error instanceof Error ? error.message : String(error)); }
  };
  const powerAction = async (action: "lock" | "sleep" | "restart" | "shutdown") => {
    if ((action === "restart" || action === "shutdown") && !window.confirm(`${action === "restart" ? "Restart" : "Shut down"} Windows now? Unsaved work may be lost.`)) return;
    try { const result = await window.atlasShell.powerAction(action); setToast(result.message); }
    catch (error) { setToast(error instanceof Error ? error.message : String(error)); }
  };

  return (
    <>
      <GlassSurface level={3} className="quick-panel panel-enter" role="dialog" ariaLabel="PC controls">
        <div className="panel-heading"><div><p className="eyebrow">Control center</p><h2>My PC</h2><p className="panel-subtitle">Windows tools, sound, performance and power.</p></div><PanelCloseButton onClick={() => void setActivePanel(null)} label="Close PC controls" /></div>

        {controls ? (
          <div className="pc-vitals">
            <div><span><i style={{ width: `${Math.round(controls.cpuPercent)}%` }} /></span><strong>{Math.round(controls.cpuPercent)}%</strong><small>CPU</small></div>
            <div><span><i style={{ width: `${memoryPercent}%` }} /></span><strong>{memoryPercent}%</strong><small>Memory</small></div>
            <div><span><i style={{ width: `${driveUsedPercent}%` }} /></span><strong>{formatBytes(controls.systemDriveAvailableBytes)}</strong><small>Drive free</small></div>
          </div>
        ) : null}

        {controls ? (
          <div className="system-controls system-controls--compact">
            <label className="range-control"><span>Volume</span><input type="range" min="0" max="1" step="0.01" value={volume} onChange={event => setVolume(Number(event.target.value))} onPointerUp={() => void systemAction({ type: "setVolume", volume })} onKeyUp={() => void systemAction({ type: "setVolume", volume })} /><strong>{Math.round(volume * 100)}%</strong></label>
            <div className="audio-actions"><button className={controls.muted ? "is-active" : ""} onClick={() => void systemAction({ type: "setMute", muted: !controls.muted })}>{controls.muted ? "Unmute" : "Mute"}</button><button onClick={() => void systemAction({ type: "openSettings", destination: "sound" })}>Sound output</button></div>
          </div>
        ) : <div className="degraded-state"><strong>Windows controls unavailable</strong><p>The native host is {snapshot.nativeHost.connection}.</p><GlassButton onClick={() => void window.atlasShell.refreshNative()}>Reconnect</GlassButton></div>}

        <section className="quick-section">
          <header><strong>Windows tools</strong><span>{controls?.networkName ?? controls?.networkStatus ?? "Offline"}</span></header>
          <div className="pc-tool-grid">
            <button data-tool="files" onClick={() => void window.atlasShell.openFileManager()}><i /><span><strong>ATLAS Files</strong><small>All files and drives</small></span></button>
            <button data-tool="tasks" onClick={() => void systemAction({ type: "openTool", tool: "taskManager" })}><i /><span><strong>Task Manager</strong><small>Full Windows activity</small></span></button>
            <button data-tool="storage" onClick={() => void systemAction({ type: "openTool", tool: "storage" })}><i /><span><strong>Storage</strong><small>{formatBytes(controls?.systemDriveAvailableBytes ?? null)} free</small></span></button>
            <button data-tool="startup" onClick={() => void systemAction({ type: "openTool", tool: "startupApps" })}><i /><span><strong>Startup Apps</strong><small>Control sign-in apps</small></span></button>
            <button data-tool="settings" onClick={() => void systemAction({ type: "openSettings", destination: "apps" })}><i /><span><strong>Windows Settings</strong><small>System preferences</small></span></button>
            <button data-tool="control" onClick={() => void systemAction({ type: "openTool", tool: "controlPanel" })}><i /><span><strong>Control Panel</strong><small>Classic Windows tools</small></span></button>
          </div>
        </section>

        <section className="quick-section">
          <header><strong>ATLAS tools</strong><span>{snapshot.windows.length} open windows</span></header>
          <div className="quick-launch-grid">
            <button onClick={() => void setActivePanel("background")}><strong>System Activity</strong><span>Close apps and inspect tasks</span></button>
            <button onClick={() => setCleanupOpen(true)}><strong>Storage Cleanup</strong><span>Analyze temporary files safely</span></button>
            <button onClick={() => void window.atlasShell.openFileManager()}><strong>ATLAS Files</strong><span>Inspect files with details</span></button>
          </div>
        </section>

        <section className="quick-section quick-performance">
          <header><strong>Shell performance</strong><span>{controls?.processCount ?? 0} Windows processes</span></header>
          <div className="segmented">{(["high-quality", "balanced", "performance"] as const).map(profile => <button key={profile} className={settings.performanceProfile === profile ? "is-active" : ""} onClick={() => void updateSettings({ performanceProfile: profile })}>{profile}</button>)}</div>
        </section>

        <div className="quick-power-row">
          <button onClick={() => void powerAction("lock")}>Lock</button>
          <button onClick={() => void powerAction("sleep")}>Sleep</button>
          <button onClick={() => void returnToWindows()}>Windows desktop</button>
          <button onClick={() => void powerAction("restart")}>Restart</button>
          <button className="is-danger" onClick={() => void powerAction("shutdown")}>Shut down</button>
        </div>
      </GlassSurface>
      {cleanupOpen ? <StorageCleanupDialog onClose={() => setCleanupOpen(false)} /> : null}
    </>
  );
}
