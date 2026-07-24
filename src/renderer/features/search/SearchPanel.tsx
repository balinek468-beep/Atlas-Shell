import { useEffect, useMemo, useRef } from "react";
import { GlassButton } from "../../components/glass/GlassButton";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { PanelCloseButton } from "../../components/panels/PanelCloseButton";
import { rankShortcuts } from "../../services/search";
import { groupApplicationsByIdentity } from "../../services/applications";
import { useShellStore } from "../../stores/shellStore";

export function SearchPanel() {
  const snapshot = useShellStore(state => state.snapshot);
  const universalQuery = useShellStore(state => state.universalQuery);
  const setUniversalQuery = useShellStore(state => state.setUniversalQuery);
  const setActivePanel = useShellStore(state => state.setActivePanel);
  const launchShortcut = useShellStore(state => state.launchShortcut);
  const launchApplication = useShellStore(state => state.launchApplication);
  const inputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => inputRef.current?.focus(), []);

  const results = useMemo(() => {
    if (!snapshot) return { applications: [], shortcuts: [] };
    const query = universalQuery.trim().toLowerCase();
    const applications = query
      ? groupApplicationsByIdentity(snapshot.applications).filter(app => `${app.displayName} ${app.executablePath ?? ""} ${app.source}`.toLowerCase().includes(query)).slice(0, 8)
      : [];
    const shortcuts = rankShortcuts(snapshot.state.shortcuts, universalQuery, snapshot.state.dock.pinnedShortcutIds, snapshot.state.recentShortcutIds).slice(0, 5);
    return { applications, shortcuts };
  }, [snapshot, universalQuery]);

  if (!snapshot) return null;
  return (
    <GlassSurface level={3} className="search-panel panel-enter" role="dialog" ariaLabel="Universal local search">
      <div className="panel-heading"><div><p className="eyebrow">Local Search</p><h2>Apps, folders and settings</h2></div><PanelCloseButton onClick={() => void setActivePanel(null)} label="Close search" /></div>
      <input
        ref={inputRef}
        className="search-field search-field--large"
        value={universalQuery}
        placeholder={`Search ${snapshot.applications.length} installed applications and Shell destinations`}
        onChange={event => setUniversalQuery(event.target.value)}
        onKeyDown={event => {
          if (event.key !== "Enter") return;
          if (results.applications[0]) void launchApplication(results.applications[0].id);
          else if (results.shortcuts[0]) void launchShortcut(results.shortcuts[0].id);
        }}
      />
      <div className="search-results">
        <section>
          <h3>{universalQuery ? "Installed applications" : "Shell destinations"}</h3>
          {results.applications.map(application => <button key={application.id} onClick={() => void launchApplication(application.id)}><span><ApplicationIcon src={application.iconDataUrl} name={application.displayName} /></span><strong>{application.displayName}</strong><small>{application.source}</small></button>)}
          {!universalQuery ? results.shortcuts.map(shortcut => <button key={shortcut.id} onClick={() => void launchShortcut(shortcut.id)}><span><ApplicationIcon src={shortcut.iconDataUrl} name={shortcut.name} fallback={shortcut.icon} /></span><strong>{shortcut.name}</strong><small>{shortcut.statusLabel ?? shortcut.availability}</small></button>) : null}
          {universalQuery && results.applications.length === 0 ? <p className="muted">No installed application matches this search.</p> : null}
        </section>
        <section className="atlas-result-boundary">
          <h3>ATLAS</h3>
          <p>{snapshot.state.atlas.state === "connected" ? "ATLAS Core is connected." : "ATLAS Core is offline. Local Windows search remains fully available."}</p>
        </section>
      </div>
    </GlassSurface>
  );
}
