import { GlassButton } from "../../components/glass/GlassButton";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { useShellStore } from "../../stores/shellStore";

export function ApplicationTargetDialog() {
  const targetDialog = useShellStore(state => state.targetDialog);
  const closeTargetDialog = useShellStore(state => state.closeTargetDialog);
  const bindShortcutTarget = useShellStore(state => state.bindShortcutTarget);
  const locateExecutable = useShellStore(state => state.locateExecutable);
  if (!targetDialog) return null;
  const { shortcut, candidates } = targetDialog;

  return (
    <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) closeTargetDialog(); }}>
      <GlassSurface level={3} className="target-dialog panel-enter" role="dialog" ariaLabel={`Select target for ${shortcut.name}`}>
        <div className="panel-heading">
          <div><p className="eyebrow">Application target</p><h2>{shortcut.name}</h2></div>
          <GlassButton tone="quiet" onClick={closeTargetDialog}>Close</GlassButton>
        </div>
        <div className="target-dialog__properties">
          <div><span>Target type</span><strong>{shortcut.targetBinding?.type ?? "Not connected"}</strong></div>
          <div><span>Resolved path</span><strong title={shortcut.targetBinding?.resolvedPath}>{shortcut.targetBinding?.resolvedPath ?? "No target selected"}</strong></div>
          <div><span>Arguments</span><strong>{shortcut.targetBinding?.arguments || "None"}</strong></div>
          <div><span>Application source</span><strong>{shortcut.applicationSource ?? shortcut.targetBinding?.source ?? "Not available"}</strong></div>
          <div><span>Availability</span><strong>{shortcut.availability}</strong></div>
          <div><span>Last launch error</span><strong>{shortcut.lastLaunchError ?? "None"}</strong></div>
        </div>
        <div className="target-dialog__list">
          <h3>{candidates.length ? `Detected installations (${candidates.length})` : "No matching installation detected"}</h3>
          {candidates.map(application => (
            <button key={application.id} onClick={() => void bindShortcutTarget(shortcut.id, application.id, true)}>
              <span className="app-list__icon"><ApplicationIcon src={application.iconDataUrl} name={application.displayName} /></span>
              <span><strong>{application.displayName}</strong><small>{application.executablePath ?? application.appUserModelId ?? application.launchPath}</small><small>{application.source}</small></span>
              <span>Use &amp; open</span>
            </button>
          ))}
        </div>
        <div className="button-row">
          <GlassButton tone="quiet" onClick={() => void locateExecutable(shortcut.id).then(closeTargetDialog)}>Locate executable</GlassButton>
          <p className="muted">The selected identity is persisted; ATLAS Shell will not substitute another edition silently.</p>
        </div>
      </GlassSurface>
    </div>
  );
}
