import { useEffect, useMemo, useState } from "react";
import type { BackgroundApplication, TrackedWindow } from "../../../types/shell";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";
import { GlassButton } from "../../components/glass/GlassButton";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { PanelCloseButton } from "../../components/panels/PanelCloseButton";
import { useShellStore } from "../../stores/shellStore";

type ActivityView = "running" | "windows" | "startup" | "system";

const viewLabels: Array<{ id: ActivityView; label: string }> = [
  { id: "running", label: "Running" },
  { id: "windows", label: "Windows" },
  { id: "startup", label: "Startup" },
  { id: "system", label: "Shell" }
];

export function BackgroundAppsPanel() {
  const snapshot = useShellStore(state => state.snapshot);
  const data = useShellStore(state => state.backgroundApplications);
  const loading = useShellStore(state => state.backgroundLoading);
  const error = useShellStore(state => state.backgroundError);
  const load = useShellStore(state => state.loadBackgroundApplications);
  const runAction = useShellStore(state => state.runBackgroundAction);
  const runShellAction = useShellStore(state => state.runShellAction);
  const windowAction = useShellStore(state => state.windowAction);
  const setActivePanel = useShellStore(state => state.setActivePanel);
  const setToast = useShellStore(state => state.setToast);
  const [view, setView] = useState<ActivityView>("running");
  const [query, setQuery] = useState("");

  useEffect(() => { void load(); }, [load]);

  const applications = data?.applications ?? [];
  const counts = {
    running: applications.filter(item => item.backgroundStatus === "running" && !item.protected).length,
    windows: snapshot?.windows.length ?? 0,
    startup: applications.filter(item => item.categories.includes("startup")).length,
    system: applications.filter(item => item.protected || item.categories.includes("shell-service")).length
  };
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleApplications = useMemo(() => applications.filter(application => {
    const matchesView = view === "running"
      ? application.backgroundStatus === "running" && !application.protected
      : view === "startup"
        ? application.categories.includes("startup")
        : application.protected || application.categories.includes("shell-service");
    const searchable = `${application.displayName} ${application.publisher ?? ""} ${application.executablePath ?? ""}`.toLocaleLowerCase();
    return view !== "windows" && matchesView && (!normalizedQuery || searchable.includes(normalizedQuery));
  }), [applications, normalizedQuery, view]);
  const visibleWindows = useMemo(() => (snapshot?.windows ?? []).filter(item => {
    const searchable = `${item.applicationName} ${item.title} ${item.executablePath ?? ""}`.toLocaleLowerCase();
    return !normalizedQuery || searchable.includes(normalizedQuery);
  }), [normalizedQuery, snapshot?.windows]);

  const openTool = async (tool: "taskManager" | "startupApps") => {
    try {
      const result = await window.atlasShell.systemAction({ type: "openTool", tool });
      setToast(result.message);
    } catch (toolError) {
      setToast(toolError instanceof Error ? toolError.message : String(toolError));
    }
  };

  if (error) {
    return (
      <GlassSurface level={3} className="background-panel panel-enter" role="dialog" ariaLabel="System Activity">
        <div className="panel-heading"><div><p className="eyebrow">Windows activity</p><h2>System Activity</h2></div><PanelCloseButton onClick={() => void setActivePanel(null)} label="Close System Activity" /></div>
        <div className="background-error" role="alert">
          <h3>System Activity could not be loaded.</h3>
          <p>{error}</p>
          <div className="button-row"><GlassButton onClick={() => void load()}>Retry</GlassButton><GlassButton tone="quiet" onClick={() => void runShellAction("openDiagnostics")}>Diagnostics</GlassButton></div>
        </div>
      </GlassSurface>
    );
  }

  return (
    <GlassSurface level={3} className="background-panel panel-enter" role="dialog" ariaLabel="System Activity">
      <div className="activity-heading">
        <div><p className="eyebrow">PC control</p><h2>System Activity</h2><p className="panel-subtitle">See what is open, close windows, or end a non-system user task.</p></div>
        <div className="button-row">
          <GlassButton onClick={() => void openTool("taskManager")}>Task Manager</GlassButton>
          <GlassButton tone="quiet" onClick={() => void load()}>Refresh</GlassButton>
          <PanelCloseButton onClick={() => void setActivePanel(null)} label="Close System Activity" />
        </div>
      </div>

      <div className="activity-toolbar">
        <div className="activity-tabs" role="tablist" aria-label="Activity view">
          {viewLabels.map(item => (
            <button key={item.id} className={view === item.id ? "is-active" : ""} role="tab" aria-selected={view === item.id} onClick={() => setView(item.id)}>
              <span>{item.label}</span><strong>{counts[item.id]}</strong>
            </button>
          ))}
        </div>
        <input value={query} onChange={event => setQuery(event.target.value)} placeholder={`Search ${view}`} aria-label={`Search ${view}`} />
      </div>

      <div className="background-panel__body">
        {loading && !data ? <div className="activity-loading">Reading current Windows activity...</div> : null}
        {view === "windows" ? (
          <ActivitySection title="Open windows" description="Activate or request a normal close from the application." count={visibleWindows.length}>
            {visibleWindows.map(item => <WindowActivityRow key={item.handle} item={item} onAction={windowAction} />)}
          </ActivitySection>
        ) : (
          <ActivitySection
            title={view === "running" ? "Background applications" : view === "startup" ? "Startup applications" : "Protected Shell services"}
            description={view === "running" ? "User applications without a visible top-level window." : view === "startup" ? "Applications configured to start with Windows." : "ATLAS components cannot be ended from this panel."}
            count={visibleApplications.length}
          >
            {visibleApplications.map(application => <BackgroundApplicationRow key={application.id} application={application} onAction={runAction} />)}
          </ActivitySection>
        )}
        {(view === "windows" ? visibleWindows.length : visibleApplications.length) === 0 ? (
          <div className="activity-empty"><strong>No matching activity</strong><span>{query ? "Try a different search." : `Nothing is currently listed in ${view}.`}</span></div>
        ) : null}
        {view === "running" && data && !data.trayEnumerationAvailable ? (
          <div className="provider-notice"><strong>Need a tray app?</strong><span>Windows keeps tray ownership. Reveal it temporarily from the control below.</span></div>
        ) : null}
      </div>

      <footer className="background-panel__footer">
        <div><strong>Windows notification area</strong><span>Reveal the native taskbar temporarily, without stopping ATLAS Shell.</span></div>
        <div className="button-row">
          {view === "startup" ? <GlassButton tone="quiet" onClick={() => void openTool("startupApps")}>Windows Startup Apps</GlassButton> : null}
          {snapshot?.taskbar.temporaryWindowsTrayMode
            ? <GlassButton onClick={() => void runShellAction("returnToAtlasTaskbar")}>Return to ATLAS taskbar</GlassButton>
            : <GlassButton tone="quiet" onClick={() => void runShellAction("showWindowsTray")}>Show Windows tray</GlassButton>}
        </div>
      </footer>
    </GlassSurface>
  );
}

function ActivitySection({ title, description, count, children }: { title: string; description: string; count: number; children: React.ReactNode }) {
  return (
    <section className="background-group">
      <header><div><h3>{title}</h3><p>{description}</p></div><span>{count}</span></header>
      <div className="background-list">{children}</div>
    </section>
  );
}

function WindowActivityRow({ item, onAction }: {
  item: TrackedWindow;
  onAction: ReturnType<typeof useShellStore.getState>["windowAction"];
}) {
  const close = () => {
    if (!window.confirm(`Close the window "${item.title}"?`)) return;
    void onAction(item.handle, "close");
  };
  return (
    <article className="background-row background-row--window">
      <span className="background-row__icon"><ApplicationIcon src={item.iconDataUrl} name={item.applicationName} /></span>
      <div className="background-row__summary"><strong>{item.title || item.applicationName}</strong><span>{item.applicationName} | {item.minimized ? "Minimized" : item.monitor}</span></div>
      <div className="background-row__actions"><button onClick={() => void onAction(item.handle, "activate")}>Activate</button><button className="is-danger" onClick={close}>Close</button></div>
    </article>
  );
}

function BackgroundApplicationRow({ application, onAction }: {
  application: BackgroundApplication;
  onAction: ReturnType<typeof useShellStore.getState>["runBackgroundAction"];
}) {
  const close = () => {
    if (!window.confirm(`Request a normal close for ${application.displayName}?`)) return;
    void onAction(application.id, "close");
  };
  const endTask = () => {
    const processLabel = `${application.processCount} process${application.processCount === 1 ? "" : "es"}`;
    if (!window.confirm(`End ${application.displayName} (${processLabel})? Unsaved work in this application may be lost.`)) return;
    void onAction(application.id, "endTask");
  };
  return (
    <article className="background-row">
      <span className="background-row__icon"><ApplicationIcon src={application.iconDataUrl} name={application.displayName} /></span>
      <div className="background-row__summary">
        <strong>{application.displayName}</strong>
        <span>{application.processCount ? `${application.processCount} process${application.processCount === 1 ? "" : "es"}` : "Not running"}{application.publisher ? ` | ${application.publisher}` : ""}</span>
      </div>
      <div className="background-row__actions">
        {application.canOpen ? <button onClick={() => void onAction(application.id, "open")}>Open</button> : null}
        {application.canClose && !application.protected ? <button onClick={close}>Close app</button> : null}
        {application.canTerminate && !application.protected ? <button className="is-danger" onClick={endTask}>End task</button> : null}
        {(application.canOpenLocation || application.canOpenProperties) ? (
          <details className="background-row__more">
            <summary>More</summary>
            <div>
              {application.canOpenLocation ? <button onClick={() => void onAction(application.id, "openLocation")}>File location</button> : null}
              {application.canOpenProperties ? <button onClick={() => void onAction(application.id, "properties")}>Properties</button> : null}
            </div>
          </details>
        ) : null}
      </div>
      <details className="background-row__details">
        <summary>Technical details</summary>
        <dl>
          <div><dt>Status</dt><dd>{application.backgroundStatus}</dd></div>
          <div><dt>Startup</dt><dd>{application.startupStatus}</dd></div>
          <div><dt>Executable</dt><dd title={application.executablePath ?? undefined}>{application.executablePath ?? "Unavailable"}</dd></div>
        </dl>
      </details>
    </article>
  );
}
