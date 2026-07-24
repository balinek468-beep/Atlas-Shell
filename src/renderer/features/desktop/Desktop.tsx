import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type WheelEvent } from "react";
import type { DesktopWidgetId, DiscoveredApplication } from "../../../types/shell";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { ContextMenu, type ContextMenuItem } from "../../components/menus/ContextMenu";
import { groupApplicationsByIdentity } from "../../services/applications";
import { useShellStore } from "../../stores/shellStore";
import { DesktopFolder } from "./DesktopFolder";
import { DesktopGrid } from "./DesktopGrid";
import { FolderEditorDialog } from "./FolderEditorDialog";
import { TopStatusStrip } from "./TopStatusStrip";
import { StorageCleanupDialog } from "../cleanup/StorageCleanupDialog";

const widgetLabels: Record<DesktopWidgetId, string> = {
  workspace: "Workspace overview",
  windows: "Live window HUD",
  recent: "Continue working",
  "local-controls": "Local controls",
  calendar: "Calendar",
  focus: "Focus scenes",
  storage: "Storage health",
  clock: "World clock",
  performance: "Performance telemetry",
  battery: "Battery and power",
  network: "Network status",
  audio: "Audio control",
  uptime: "System uptime",
  "quick-launch": "Quick launch",
  notifications: "Notification digest",
  "atlas-status": "ATLAS Core status"
};

type ApplicationMenu = { x: number; y: number; application: DiscoveredApplication } | null;
type ApplicationFilter = "all" | "running" | "pinned" | "desktop" | "store";
type ApplicationDensity = "compact" | "comfortable";
type ApplicationLayout = "grid" | "list";

const formatBytes = (bytes: number | null | undefined) => {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) return "Unavailable";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value >= 10 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
};

const formatDuration = (seconds: number | null | undefined) => {
  const totalMinutes = Math.floor((seconds ?? 0) / 60);
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  return days ? `${days}d ${hours}h` : `${hours}h ${minutes}m`;
};

export function Desktop() {
  const snapshot = useShellStore(state => state.snapshot);
  const setActivePanel = useShellStore(state => state.setActivePanel);
  const launchShortcut = useShellStore(state => state.launchShortcut);
  const launchApplication = useShellStore(state => state.launchApplication);
  const setFolderEditor = useShellStore(state => state.setFolderEditor);
  const setOpenFolder = useShellStore(state => state.setOpenFolder);
  const updateSettings = useShellStore(state => state.updateSettings);
  const windowAction = useShellStore(state => state.windowAction);
  const setToast = useShellStore(state => state.setToast);
  const [page, setPage] = useState(0);
  const [applicationQuery, setApplicationQuery] = useState("");
  const [applicationFilter, setApplicationFilter] = useState<ApplicationFilter>("all");
  const [applicationDensity, setApplicationDensity] = useState<ApplicationDensity>("compact");
  const [applicationLayout, setApplicationLayout] = useState<ApplicationLayout>("grid");
  const [applicationSidebarOpen, setApplicationSidebarOpen] = useState(true);
  const [selectedApplicationKey, setSelectedApplicationKey] = useState<string | null>(null);
  const [applicationMenu, setApplicationMenu] = useState<ApplicationMenu>(null);
  const [widgetMenuOpen, setWidgetMenuOpen] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [desktopEditMode, setDesktopEditMode] = useState(false);
  const [dragOffset, setDragOffset] = useState(0);
  const [viewport, setViewport] = useState(() => ({ width: window.innerWidth, height: window.innerHeight }));
  const drag = useRef<{ pointerId: number; startX: number; startY: number } | null>(null);
  const suppressClick = useRef(false);

  const applications = useMemo(
    () => groupApplicationsByIdentity(snapshot?.applications.filter(application => application.available) ?? []),
    [snapshot?.applications]
  );
  const runningApplicationKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const windowItem of snapshot?.windows ?? []) {
      if (windowItem.applicationId) keys.add(windowItem.applicationId);
      if (windowItem.identityKey) keys.add(windowItem.identityKey);
    }
    return keys;
  }, [snapshot?.windows]);
  const pinnedApplicationKeys = useMemo(() => {
    const keys = new Set<string>();
    if (!snapshot) return keys;
    for (const shortcutId of snapshot.state.dock.pinnedShortcutIds) {
      const shortcut = snapshot.state.shortcuts.find(item => item.id === shortcutId);
      const applicationId = shortcut?.targetBinding?.applicationId;
      if (!applicationId) continue;
      keys.add(applicationId);
      const application = snapshot.applications.find(item => item.id === applicationId);
      if (application) keys.add(application.identityKey);
    }
    return keys;
  }, [snapshot]);
  const matchesApplicationFilter = (application: DiscoveredApplication, filter: ApplicationFilter) => {
    if (filter === "running") return runningApplicationKeys.has(application.id) || runningApplicationKeys.has(application.identityKey);
    if (filter === "pinned") return pinnedApplicationKeys.has(application.id) || pinnedApplicationKeys.has(application.identityKey);
    if (filter === "desktop") return application.targetType !== "packaged";
    if (filter === "store") return application.targetType === "packaged";
    return true;
  };
  const applicationFilterCounts = useMemo<Record<ApplicationFilter, number>>(() => ({
    all: applications.length,
    running: applications.filter(application => matchesApplicationFilter(application, "running")).length,
    pinned: applications.filter(application => matchesApplicationFilter(application, "pinned")).length,
    desktop: applications.filter(application => matchesApplicationFilter(application, "desktop")).length,
    store: applications.filter(application => matchesApplicationFilter(application, "store")).length
  }), [applications, pinnedApplicationKeys, runningApplicationKeys]);
  const filteredApplications = useMemo(() => {
    const query = applicationQuery.trim().toLocaleLowerCase();
    return applications.filter(application => {
      if (!matchesApplicationFilter(application, applicationFilter)) return false;
      if (!query) return true;
      return `${application.displayName} ${application.executablePath ?? ""} ${application.source}`.toLocaleLowerCase().includes(query);
    });
  }, [applicationFilter, applicationQuery, applications, pinnedApplicationKeys, runningApplicationKeys]);
  const applicationPages = useMemo(() => {
    const pages: DiscoveredApplication[][] = [];
    const sidebarWidth = viewport.width > 900 && applicationSidebarOpen ? 206 : 16;
    const usableWidth = Math.max(420, viewport.width - 76 - sidebarWidth);
    const availableHeight = Math.max(210, viewport.height - 465);
    const applicationsPerPage = applicationLayout === "list"
      ? Math.min(40, Math.max(16, Math.floor(usableWidth / 225) * Math.max(4, Math.floor(availableHeight / 42))))
      : Math.min(
          48,
          Math.max(
            20,
            Math.floor(usableWidth / (applicationDensity === "compact" ? 92 : 120))
              * Math.max(3, Math.floor(availableHeight / (applicationDensity === "compact" ? 74 : 98)))
          )
        );
    for (let index = 0; index < filteredApplications.length; index += applicationsPerPage) {
      pages.push(filteredApplications.slice(index, index + applicationsPerPage));
    }
    return pages.length ? pages : [[]];
  }, [applicationDensity, applicationLayout, applicationSidebarOpen, filteredApplications, viewport]);
  const pageCount = applicationPages.length + 1;

  useEffect(() => {
    const onResize = () => setViewport({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  useEffect(() => setPage(current => Math.min(current, pageCount - 1)), [pageCount]);
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const isInput = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
      if (page > 0 && ((!isInput && event.key === "/") || (event.ctrlKey && event.key.toLowerCase() === "f"))) {
        event.preventDefault();
        const search = document.querySelector<HTMLInputElement>('.desktop-page[aria-hidden="false"] .application-library-search input');
        search?.focus();
        search?.select();
        return;
      }
      if (isInput) return;
      if (event.key === "PageDown") {
        event.preventDefault();
        setPage(current => Math.min(pageCount - 1, current + 1));
      }
      if (event.key === "PageUp") {
        event.preventDefault();
        setPage(current => Math.max(0, current - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [page, pageCount]);

  if (!snapshot) return null;
  const { state } = snapshot;
  const recent = state.recentShortcutIds.map(id => state.shortcuts.find(shortcut => shortcut.id === id)).filter(Boolean).slice(0, 3);
  const visibleShortcuts = state.shortcuts.filter(shortcut => !shortcut.hidden);
  const missingCount = visibleShortcuts.filter(shortcut => shortcut.availability === "missing").length;
  const selectedWidgets = state.settings.desktopWidgets;
  const applicationsByIdentity = new Map(applications.map(application => [application.identityKey, application]));
  const controls = snapshot.systemControls;
  const memoryPercent = controls?.memoryTotalBytes ? Math.round((controls.memoryUsedBytes / controls.memoryTotalBytes) * 100) : 0;
  const driveUsedPercent = controls?.systemDriveTotalBytes && controls.systemDriveAvailableBytes !== null
    ? Math.round(((controls.systemDriveTotalBytes - controls.systemDriveAvailableBytes) / controls.systemDriveTotalBytes) * 100)
    : 0;
  const today = new Date();
  const calendarDays = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() - today.getDay() + 1 + index);
    return date;
  });
  const folderPreviewItems = (folder: (typeof state.folders)[number]) => [
    ...folder.shortcutIds.map(id => {
      const shortcut = state.shortcuts.find(item => item.id === id);
      return shortcut ? { id: `shortcut:${id}`, name: shortcut.name, iconDataUrl: shortcut.iconDataUrl, fallback: shortcut.icon } : null;
    }),
    ...folder.applicationIdentityKeys.map(identityKey => {
      const application = applicationsByIdentity.get(identityKey);
      return application ? { id: `application:${identityKey}`, name: application.displayName, iconDataUrl: application.iconDataUrl, fallback: undefined } : null;
    })
  ].filter(Boolean).slice(0, 4);

  const runSystemAction = async (action: Parameters<typeof window.atlasShell.systemAction>[0]) => {
    try { const result = await window.atlasShell.systemAction(action); setToast(result.message); }
    catch (error) { setToast(error instanceof Error ? error.message : String(error)); }
  };

  const goToPage = (nextPage: number) => {
    setApplicationMenu(null);
    setWidgetMenuOpen(false);
    if (nextPage !== 0) setDesktopEditMode(false);
    setDragOffset(0);
    setPage(Math.max(0, Math.min(pageCount - 1, nextPage)));
  };
  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || desktopEditMode || (event.target as HTMLElement).closest("input, .desktop-page-navigation")) return;
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.current.startX;
    const deltaY = event.clientY - drag.current.startY;
    if (Math.abs(deltaX) > Math.abs(deltaY) && Math.abs(deltaX) > 8) setDragOffset(deltaX * 0.82);
  };
  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - drag.current.startX;
    const deltaY = event.clientY - drag.current.startY;
    drag.current = null;
    setDragOffset(0);
    if (Math.abs(deltaX) > 72 && Math.abs(deltaX) > Math.abs(deltaY)) {
      suppressClick.current = true;
      goToPage(page + (deltaX < 0 ? 1 : -1));
      window.setTimeout(() => { suppressClick.current = false; }, 80);
    }
  };
  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    if (Math.abs(event.deltaX) < 42 || Math.abs(event.deltaX) < Math.abs(event.deltaY)) return;
    goToPage(page + (event.deltaX > 0 ? 1 : -1));
  };
  const toggleWidget = (widget: DesktopWidgetId) => {
    const nextWidgets = selectedWidgets.includes(widget)
      ? selectedWidgets.filter(item => item !== widget)
      : [...selectedWidgets, widget];
    void updateSettings({ desktopWidgets: nextWidgets, showWidgets: nextWidgets.length > 0 });
  };
  const applicationMenuItems = (application: DiscoveredApplication): ContextMenuItem[] => [
    { id: "open", label: "Open", detail: application.displayName, onSelect: () => { setApplicationMenu(null); void launchApplication(application.id); } },
    { id: "folder", label: "Add to folder...", onSelect: () => { setApplicationMenu(null); setFolderEditor({ initialApplicationIdentityKey: application.identityKey }); } },
    ...(application.executablePath ? [
      { id: "location", label: "Open file location", separatorBefore: true, onSelect: () => { setApplicationMenu(null); void window.atlasShell.fileOperation({ type: "openInExplorer", path: application.executablePath! }); } },
      { id: "properties", label: "Properties", onSelect: () => { setApplicationMenu(null); void window.atlasShell.fileOperation({ type: "properties", path: application.executablePath! }); } }
    ] : [])
  ];

  return (
    <div className="desktop-shell">
      <TopStatusStrip />
      <nav className="desktop-page-navigation" aria-label="Desktop pages">
        <div className="desktop-page-tabs" role="tablist">
          <button className={page === 0 ? "is-active" : ""} role="tab" aria-selected={page === 0} onClick={() => goToPage(0)}>Home</button>
          <button className={page > 0 ? "is-active" : ""} role="tab" aria-selected={page > 0} onClick={() => goToPage(1)}>Apps <span>{applications.length}</span></button>
        </div>
        {page > 0 ? (
          <div className="desktop-library-context"><span>Application library</span><small>{filteredApplications.length} shown</small></div>
        ) : (
          <div className="desktop-home-controls">
            <button
              className={`desktop-arrange-toggle ${desktopEditMode ? "is-active" : ""}`}
              aria-pressed={desktopEditMode}
              onClick={() => {
                setDesktopEditMode(current => !current);
                setWidgetMenuOpen(false);
              }}
            >
              <i aria-hidden="true" />
              {desktopEditMode ? "Done" : "Arrange"}
            </button>
            <div className="desktop-widget-control">
              <button className={widgetMenuOpen ? "is-active" : ""} onClick={() => setWidgetMenuOpen(current => !current)}>Widgets</button>
              {widgetMenuOpen ? (
                <div className="desktop-widget-menu glass glass--level-3">
                  <header>
                    <span><strong>HUD modules</strong><small>{selectedWidgets.length} of {Object.keys(widgetLabels).length} active</small></span>
                    <div><button onClick={() => void updateSettings({ desktopWidgets: Object.keys(widgetLabels) as DesktopWidgetId[], showWidgets: true })}>All</button><button onClick={() => void updateSettings({ desktopWidgets: [], showWidgets: false })}>Clear</button></div>
                  </header>
                  {Object.entries(widgetLabels).map(([id, label]) => (
                    <label key={id}>
                      <input type="checkbox" checked={selectedWidgets.includes(id as DesktopWidgetId)} onChange={() => toggleWidget(id as DesktopWidgetId)} />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="desktop-layout-switcher" aria-label="Desktop layout">
              {([
                ["focused", "Focus"],
                ["standard", "Balanced"],
                ["dense", "Compact"]
              ] as const).map(([id, label]) => (
                <button key={id} className={state.settings.desktopLayoutPreset === id ? "is-active" : ""} onClick={() => void updateSettings({ desktopLayoutPreset: id })}>{label}</button>
              ))}
            </div>
          </div>
        )}
        <div className="desktop-page-controls">
          <button className="icon-command" aria-label="Previous desktop page" title="Previous page" disabled={page === 0} onClick={() => goToPage(page - 1)}>‹</button>
          <div className="desktop-page-dots" aria-label={`Page ${page + 1} of ${pageCount}`}>
            {Array.from({ length: pageCount }, (_, index) => (
              <button key={index} className={index === page ? "is-active" : ""} aria-label={`Go to page ${index + 1}`} onClick={() => goToPage(index)} />
            ))}
          </div>
          <span>{page === 0 ? "Home" : `${page}/${applicationPages.length}`}</span>
          <button className="icon-command" aria-label="Next desktop page" title="Next page" disabled={page === pageCount - 1} onClick={() => goToPage(page + 1)}>›</button>
        </div>
      </nav>

      <div
        className={`desktop-pages-viewport ${dragOffset ? "is-dragging" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        onClickCapture={event => {
          if (!suppressClick.current) return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <div className="desktop-pages-track" style={{ transform: `translate3d(calc(${-page * 100}% + ${dragOffset}px), 0, 0)` }}>
          <section className="desktop-page desktop-page--home" aria-hidden={page !== 0}>
            <div className={`desktop-main ${state.settings.showWidgets ? "" : "desktop-main--full"}`}>
              <section className="desktop-workspace" aria-label="Desktop favorites">
                <header className="desktop-workspace__heading">
                  <div><p className="eyebrow">My desktop</p><h2>Favorites</h2><span>{visibleShortcuts.length} shortcuts and {state.folders.length} folders</span></div>
                  <div>
                    <button onClick={() => goToPage(1)}>All apps</button>
                    <button onClick={() => void setActivePanel("search")}>Search</button>
                    <button onClick={() => setFolderEditor({})}>New folder</button>
                  </div>
                </header>
                <DesktopGrid editMode={desktopEditMode} />
              </section>
              {state.settings.showWidgets ? (
                <aside className="home-stack" aria-label="PC hub">
                  {selectedWidgets.includes("workspace") ? (
                    <GlassSurface level={1} className="home-hero pc-overview">
                      <div className="workspace-overview__topline">
                        <div><p className="eyebrow">This PC</p><h1>System overview</h1></div>
                        <span className={`atlas-chip ${snapshot.nativeHost.connection === "connected" ? "is-online" : ""}`}>{snapshot.nativeHost.connection}</span>
                      </div>
                      <div className="pc-overview__metrics">
                        <div><span><i style={{ width: `${Math.round(controls?.cpuPercent ?? 0)}%` }} /></span><p><strong>{Math.round(controls?.cpuPercent ?? 0)}%</strong><small>CPU</small></p></div>
                        <div><span><i style={{ width: `${memoryPercent}%` }} /></span><p><strong>{memoryPercent}%</strong><small>Memory</small></p></div>
                        <div><span><i style={{ width: `${driveUsedPercent}%` }} /></span><p><strong>{formatBytes(controls?.systemDriveAvailableBytes)}</strong><small>Drive free</small></p></div>
                      </div>
                      <div className="pc-overview__status"><span>{controls?.networkName ?? controls?.networkStatus ?? "Network unavailable"}</span><span>{controls?.processCount ?? 0} processes</span><span>{snapshot.windows.length} windows</span></div>
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("windows") ? (
                    <GlassSurface level={1} className="widget-surface live-windows-widget widget-span-wide">
                      <div className="widget-surface__heading">
                        <span>Live windows</span>
                        <button onClick={() => void setActivePanel("switcher")}>{snapshot.windows.length} active</button>
                      </div>
                      <div className="live-windows-widget__grid">
                        {snapshot.windows.slice(0, 4).map(item => (
                          <article key={item.handle} className={item.foreground ? "is-foreground" : ""}>
                            <button className="live-window__activate" onClick={() => void windowAction(item.handle, "activate")}>
                              <span className="live-window__preview">
                                <i /><ApplicationIcon src={item.iconDataUrl} name={item.applicationName} />
                                <small>{item.minimized ? "MIN" : item.foreground ? "LIVE" : "OPEN"}</small>
                              </span>
                              <span><strong>{item.applicationName}</strong><small>{item.title || "Untitled window"}</small></span>
                            </button>
                            <span className="live-window__actions">
                              <button title="Minimize" aria-label={`Minimize ${item.title}`} onClick={() => void windowAction(item.handle, "minimize")}>_</button>
                              <button title="Close" aria-label={`Close ${item.title}`} onClick={() => void windowAction(item.handle, "close")}>x</button>
                            </span>
                          </article>
                        ))}
                        {snapshot.windows.length === 0 ? <button className="live-windows-widget__empty" onClick={() => goToPage(1)}><strong>No open windows</strong><span>Launch an app from the library</span></button> : null}
                      </div>
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("clock") ? (
                    <GlassSurface level={1} className="widget-surface micro-widget clock-widget">
                      <div><p>{today.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</p><strong>Warsaw</strong><small>{today.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}</small></div>
                      <span>UTC+2</span>
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("performance") ? (
                    <GlassSurface level={1} className="widget-surface telemetry-widget">
                      <div className="widget-surface__heading"><span>Telemetry</span><small>{controls?.processCount ?? 0} processes</small></div>
                      <div className="telemetry-widget__bars">
                        <div><span>CPU</span><i><b style={{ width: `${Math.round(controls?.cpuPercent ?? 0)}%` }} /></i><strong>{Math.round(controls?.cpuPercent ?? 0)}%</strong></div>
                        <div><span>RAM</span><i><b style={{ width: `${memoryPercent}%` }} /></i><strong>{memoryPercent}%</strong></div>
                        <div><span>DISK</span><i><b style={{ width: `${driveUsedPercent}%` }} /></i><strong>{driveUsedPercent}%</strong></div>
                      </div>
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("battery") ? (
                    <GlassSurface level={1} className="widget-surface micro-widget battery-widget">
                      <span className="battery-widget__icon"><i style={{ width: `${controls?.batteryPercent ?? 100}%` }} /></span>
                      <div><strong>{controls?.batteryPercent === null || controls?.batteryPercent === undefined ? "Desktop" : `${controls.batteryPercent}%`}</strong><small>{controls?.onAcPower ? "External power" : "On battery"}</small></div>
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("network") ? (
                    <GlassSurface level={1} className="widget-surface micro-widget network-widget" onClick={() => void setActivePanel("quick")}>
                      <span className={`network-widget__signal ${controls?.networkStatus === "connected" ? "is-online" : ""}`}><i /><i /><i /></span>
                      <div><strong>{controls?.networkName ?? "Network"}</strong><small>{controls?.networkStatus ?? "Unavailable"}</small></div>
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("audio") ? (
                    <GlassSurface level={1} className="widget-surface audio-widget">
                      <div className="widget-surface__heading"><span>Audio</span><button onClick={() => void runSystemAction({ type: "setMute", muted: !(controls?.muted ?? false) })}>{controls?.muted ? "Unmute" : "Mute"}</button></div>
                      <div className="audio-widget__level"><strong>{Math.round((controls?.volume ?? 0) * 100)}</strong><span>%</span><i><b style={{ width: `${(controls?.volume ?? 0) * 100}%` }} /></i></div>
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("uptime") ? (
                    <GlassSurface level={1} className="widget-surface micro-widget uptime-widget">
                      <span className="uptime-widget__pulse" /><div><strong>{formatDuration(controls?.uptimeSeconds)}</strong><small>System uptime</small></div>
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("quick-launch") ? (
                    <GlassSurface level={1} className="widget-surface quick-launch-widget">
                      <div className="widget-surface__heading"><span>Quick launch</span><button onClick={() => goToPage(1)}>Library</button></div>
                      <div>{state.dock.pinnedShortcutIds.slice(0, 6).map(id => {
                        const shortcut = state.shortcuts.find(item => item.id === id);
                        return shortcut ? <button key={id} title={shortcut.name} onClick={() => void launchShortcut(id)}><ApplicationIcon src={shortcut.iconDataUrl} name={shortcut.name} fallback={shortcut.icon} /></button> : null;
                      })}</div>
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("notifications") ? (
                    <GlassSurface level={1} className="widget-surface notification-digest-widget" onClick={() => void setActivePanel("notifications")}>
                      <span className="notification-mail-glyph" />
                      <div><strong>{state.notifications.filter(item => !item.read).length} unread</strong><small>{state.notifications[0]?.title ?? "No new messages"}</small></div>
                      <b>{state.notifications.length}</b>
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("atlas-status") ? (
                    <GlassSurface level={1} className="widget-surface atlas-core-widget" onClick={() => void setActivePanel("atlas")}>
                      <span>A</span><div><strong>ATLAS Core</strong><small>{state.atlas.message}</small></div><i className={state.atlas.state === "connected" ? "is-online" : ""} />
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("calendar") ? (
                    <GlassSurface level={1} className="widget-surface widget-surface--compact calendar-widget">
                      <div className="calendar-widget__heading">
                        <span><strong>{today.toLocaleDateString(undefined, { weekday: "long" })}</strong><small>{today.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</small></span>
                        <b>{today.getDate()}</b>
                      </div>
                      <div className="calendar-widget__week">
                        {calendarDays.map(date => (
                          <span key={date.toISOString()} className={date.toDateString() === today.toDateString() ? "is-today" : ""}>
                            <small>{date.toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2)}</small>
                            <strong>{date.getDate()}</strong>
                          </span>
                        ))}
                      </div>
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("focus") ? (
                    <GlassSurface level={1} className="widget-surface widget-surface--compact focus-widget">
                      <div className="widget-surface__heading"><span>Scenes</span><small>One-click workspace</small></div>
                      <div className="focus-widget__scenes">
                        <button onClick={() => void updateSettings({ desktopLayoutPreset: "focused", performanceProfile: "balanced" })}><i data-scene="focus" /><span><strong>Focus</strong><small>Quiet layout</small></span></button>
                        <button onClick={() => void updateSettings({ desktopLayoutPreset: "standard", performanceProfile: "high-quality" })}><i data-scene="create" /><span><strong>Create</strong><small>Visual quality</small></span></button>
                        <button onClick={() => void updateSettings({ desktopLayoutPreset: "dense", performanceProfile: "performance" })}><i data-scene="game" /><span><strong>Game</strong><small>Performance</small></span></button>
                      </div>
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("recent") ? (
                    <GlassSurface level={1} className="widget-surface">
                      <div className="widget-surface__heading">
                        <span>Open now</span>
                        <button onClick={() => void setActivePanel("switcher")}>{snapshot.windows.length} windows</button>
                      </div>
                      <div className="window-mini-list">
                        {snapshot.windows.slice(0, 3).map(item => (
                          <div key={item.handle}>
                            <button className="window-mini-list__activate" onClick={() => void windowAction(item.handle, "activate")}>
                              <span><ApplicationIcon src={item.iconDataUrl} name={item.applicationName} /></span><strong>{item.title || item.applicationName}</strong><small>{item.minimized ? "Minimized" : item.applicationName}</small>
                            </button>
                            <button className="window-mini-list__close" title={`Close ${item.title}`} aria-label={`Close ${item.title}`} onClick={() => void windowAction(item.handle, "close")}>x</button>
                          </div>
                        ))}
                        {snapshot.windows.length === 0 ? recent.map(shortcut => shortcut ? (
                          <div key={shortcut.id}><button className="window-mini-list__activate" onClick={() => void launchShortcut(shortcut.id)}><span><ApplicationIcon src={shortcut.iconDataUrl} name={shortcut.name} fallback={shortcut.icon} /></span><strong>{shortcut.name}</strong><small>Recent</small></button></div>
                        ) : null) : null}
                        {snapshot.windows.length === 0 && recent.length === 0 ? <p className="muted">Open an app and it will appear here.</p> : null}
                      </div>
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("local-controls") ? (
                    <GlassSurface level={1} className="widget-surface pc-access">
                      <div className="widget-surface__heading">
                        <span>Quick access</span>
                        <small>Windows and ATLAS tools</small>
                      </div>
                      <div className="pc-access__grid">
                        <button data-action="files" onClick={() => void window.atlasShell.openFileManager()}><i /><span><strong>ATLAS Files</strong><small>All files and drives</small></span></button>
                        <button data-action="activity" onClick={() => void setActivePanel("background")}><i /><span><strong>Activity</strong><small>Close apps</small></span></button>
                        <button data-action="tasks" onClick={() => void runSystemAction({ type: "openTool", tool: "taskManager" })}><i /><span><strong>Task Manager</strong><small>Full details</small></span></button>
                        <button data-action="cleanup" onClick={() => setCleanupOpen(true)}><i /><span><strong>Cleanup</strong><small>Temporary files</small></span></button>
                        <button data-action="settings" onClick={() => void runSystemAction({ type: "openSettings", destination: "apps" })}><i /><span><strong>Windows</strong><small>Settings</small></span></button>
                        <button data-action="controls" onClick={() => void setActivePanel("quick")}><i /><span><strong>Controls</strong><small>Sound and power</small></span></button>
                      </div>
                      {missingCount ? <button className="pc-access__notice" onClick={() => void setActivePanel("settings")}>{missingCount} shortcuts need an application target</button> : null}
                    </GlassSurface>
                  ) : null}
                  {selectedWidgets.includes("storage") ? (
                    <GlassSurface level={1} className="widget-surface storage-widget">
                      <div className="widget-surface__heading"><span>System drive</span><button onClick={() => setCleanupOpen(true)}>Clean up</button></div>
                      <div className="storage-widget__summary">
                        <div className="storage-widget__ring" style={{ "--drive-used": `${driveUsedPercent * 3.6}deg` } as CSSProperties}><span>{driveUsedPercent}%</span></div>
                        <div><strong>{formatBytes(controls?.systemDriveAvailableBytes)} free</strong><small>Temporary files can be reviewed before removal.</small><span><i style={{ width: `${driveUsedPercent}%` }} /></span></div>
                      </div>
                    </GlassSurface>
                  ) : null}
                </aside>
              ) : null}
            </div>
          </section>

          {applicationPages.map((applicationsOnPage, applicationPageIndex) => {
            const selectedApplication = applicationsOnPage.find(application => application.identityKey === selectedApplicationKey) ?? applicationsOnPage[0] ?? null;
            return (
              <section
                className={`desktop-page desktop-page--applications desktop-page--applications-${applicationDensity} desktop-page--application-${applicationLayout} ${applicationSidebarOpen ? "" : "is-sidebar-collapsed"}`}
                key={applicationPageIndex}
                aria-hidden={page !== applicationPageIndex + 1}
              >
                <aside className="application-library-sidebar">
                  <header><span><strong>Library</strong><small>Installed on this PC</small></span><button aria-label="Hide application sidebar" title="Hide sidebar" onClick={() => setApplicationSidebarOpen(false)}><i /></button></header>
                  <nav aria-label="Application filters">
                    {([
                      ["all", "All applications"],
                      ["running", "Running now"],
                      ["pinned", "Pinned"],
                      ["desktop", "Desktop apps"],
                      ["store", "Store apps"]
                    ] as const).map(([id, label]) => (
                      <button
                        key={id}
                        className={applicationFilter === id ? "is-active" : ""}
                        aria-pressed={applicationFilter === id}
                        onClick={() => { setApplicationFilter(id); setPage(1); }}
                      >
                        <span><i className={`application-filter-icon application-filter-icon--${id}`} aria-hidden="true" />{label}</span>
                        <small>{applicationFilterCounts[id]}</small>
                      </button>
                    ))}
                  </nav>
                  {state.folders.length ? (
                    <section className="application-sidebar-folders">
                      <header><span>Stacks</span><button aria-label="Create application folder" title="New folder" onClick={() => setFolderEditor({})}>+</button></header>
                      {state.folders.map(folder => (
                        <button key={folder.id} onClick={() => setOpenFolder(folder.id)}>
                          <i className="application-sidebar-folder-icon" />
                          <span>{folder.name}</span>
                          <small>{folder.shortcutIds.length + folder.applicationIdentityKeys.length}</small>
                        </button>
                      ))}
                    </section>
                  ) : null}
                  <footer><span>{applications.length}</span><small>applications indexed</small></footer>
                </aside>
                <div className="application-library-main">
                  <header className="application-page-heading">
                    <div className="application-page-title">
                      {!applicationSidebarOpen ? <button className="application-sidebar-toggle" aria-label="Show application sidebar" title="Show sidebar" onClick={() => setApplicationSidebarOpen(true)}><i /></button> : null}
                      <div>
                        <p className="eyebrow">Application library</p>
                        <h2>{applicationQuery ? "Search results" : applicationFilter === "all" ? "All applications" : ([
                          ["running", "Running now"],
                          ["pinned", "Pinned applications"],
                          ["desktop", "Desktop applications"],
                          ["store", "Store applications"]
                        ] as const).find(([id]) => id === applicationFilter)?.[1]}</h2>
                      </div>
                    </div>
                    <div className="application-page-toolbar">
                      <label className="application-library-search">
                        <i aria-hidden="true" />
                        <input
                          value={applicationQuery}
                          placeholder="Search applications"
                          aria-label="Search applications"
                          onChange={event => { setApplicationQuery(event.target.value); setPage(1); }}
                        />
                        {applicationQuery ? <button aria-label="Clear application search" title="Clear search" onClick={() => setApplicationQuery("")}>x</button> : null}
                      </label>
                      <div className="application-layout-switcher" aria-label="Application layout">
                        <button className={applicationLayout === "grid" ? "is-active" : ""} aria-label="Icon grid" title="Icon grid" onClick={() => setApplicationLayout("grid")}><i className="application-layout-icon application-layout-icon--grid" /></button>
                        <button className={applicationLayout === "list" ? "is-active" : ""} aria-label="Application list" title="Application list" onClick={() => setApplicationLayout("list")}><i className="application-layout-icon application-layout-icon--list" /></button>
                      </div>
                      {applicationLayout === "grid" ? (
                        <div className="application-density-switcher" aria-label="Application density">
                          <button className={applicationDensity === "compact" ? "is-active" : ""} aria-label="Compact application grid" title="Compact grid" onClick={() => { setApplicationDensity("compact"); setPage(1); }}><i className="density-icon density-icon--compact" /></button>
                          <button className={applicationDensity === "comfortable" ? "is-active" : ""} aria-label="Comfortable application grid" title="Comfortable grid" onClick={() => { setApplicationDensity("comfortable"); setPage(1); }}><i className="density-icon density-icon--comfortable" /></button>
                        </div>
                      ) : null}
                      <button className="application-new-folder" onClick={() => setFolderEditor({})}>New folder</button>
                    </div>
                  </header>

                  {applicationPageIndex === 0 && state.folders.length ? (
                    <section className="application-folder-shelf" aria-label="Application folder stacks">
                      <header><span>Stacks</span><small>Folders stay available on the desktop, in Apps and in the Dock.</small></header>
                      <div>
                        {state.folders.map(folder => {
                          const previews = folderPreviewItems(folder);
                          const count = folder.shortcutIds.length + folder.applicationIdentityKeys.length;
                          return (
                            <button key={folder.id} onClick={() => setOpenFolder(folder.id)}>
                              <span className="application-folder-shelf__preview">
                                {previews.map(preview => preview ? <ApplicationIcon key={preview.id} src={preview.iconDataUrl} name={preview.name} fallback={preview.fallback} /> : null)}
                                {previews.length === 0 ? <i /> : null}
                              </span>
                              <span><strong>{folder.name}</strong><small>{count} {count === 1 ? "app" : "apps"}</small></span>
                            </button>
                          );
                        })}
                        <button className="application-folder-shelf__new" onClick={() => setFolderEditor({})}><i /><span><strong>New Stack</strong><small>Group applications</small></span></button>
                      </div>
                    </section>
                  ) : null}

                  <div className="application-browser">
                    <div className={`desktop-application-grid desktop-application-grid--${applicationLayout}`}>
                      {applicationsOnPage.map(application => {
                        const isRunning = runningApplicationKeys.has(application.id) || runningApplicationKeys.has(application.identityKey);
                        return (
                          <button
                            className={`desktop-application ${selectedApplication?.identityKey === application.identityKey ? "is-inspected" : ""}`}
                            key={application.identityKey}
                            title={application.displayName}
                            onMouseEnter={() => setSelectedApplicationKey(application.identityKey)}
                            onFocus={() => setSelectedApplicationKey(application.identityKey)}
                            onClick={() => void launchApplication(application.id)}
                            onContextMenu={event => {
                              event.preventDefault();
                              event.stopPropagation();
                              setSelectedApplicationKey(application.identityKey);
                              setApplicationMenu({ x: event.clientX, y: event.clientY, application });
                            }}
                          >
                            <span className="desktop-application__icon"><ApplicationIcon src={application.iconDataUrl} name={application.displayName} /></span>
                            <strong>{application.displayName}</strong>
                            <small>{application.targetType === "packaged" ? "Store app" : "Desktop app"}</small>
                            <span className="desktop-application__list-meta">{application.source}<small>{application.executablePath ?? application.identityKey}</small></span>
                            {isRunning ? <i className="desktop-application__running" aria-label="Running" /> : null}
                          </button>
                        );
                      })}
                      {applicationsOnPage.length === 0 ? <div className="application-page-empty">No applications found.</div> : null}
                    </div>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      </div>
      <DesktopFolder />
      <FolderEditorDialog />
      {cleanupOpen ? <StorageCleanupDialog onClose={() => setCleanupOpen(false)} /> : null}
      {applicationMenu ? <ContextMenu x={applicationMenu.x} y={applicationMenu.y} items={applicationMenuItems(applicationMenu.application)} onDismiss={() => setApplicationMenu(null)} /> : null}
    </div>
  );
}
