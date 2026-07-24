import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GlassButton } from "../../components/glass/GlassButton";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { useShellStore } from "../../stores/shellStore";

export function TopStatusStrip() {
  const snapshot = useShellStore(state => state.snapshot);
  const setActivePanel = useShellStore(state => state.setActivePanel);
  const runShellAction = useShellStore(state => state.runShellAction);
  const [now, setNow] = useState(() => new Date());
  const [shellMenuOpen, setShellMenuOpen] = useState(false);
  const menuButtonRef = useRef<HTMLDivElement | null>(null);
  const menuPanelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const close = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuButtonRef.current?.contains(target) && !menuPanelRef.current?.contains(target)) setShellMenuOpen(false);
    };
    const closeFromKeyboard = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShellMenuOpen(false);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", closeFromKeyboard);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", closeFromKeyboard);
    };
  }, []);
  useEffect(() => {
    if (snapshot?.state.dock.activePanel) setShellMenuOpen(false);
  }, [snapshot?.state.dock.activePanel]);

  const dateLabel = useMemo(() => now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }), [now]);
  const timeLabel = useMemo(() => now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }), [now]);

  if (!snapshot) return null;
  const controls = snapshot.systemControls;
  const hostReady = snapshot.nativeHost.connection === "connected";
  const memoryPercent = controls?.memoryTotalBytes ? Math.round((controls.memoryUsedBytes / controls.memoryTotalBytes) * 100) : 0;
  const cpuPercent = Math.round(controls?.cpuPercent ?? 0);
  const unreadNotifications = snapshot.state.notifications.filter(item => !item.read).length;

  return (
    <header className="top-strip">
      <GlassSurface level={1} className="top-strip__time"><strong>{timeLabel}</strong><span>{dateLabel}</span></GlassSurface>
      <GlassSurface level={1} className="top-strip__status">
        <button className="status-pill status-pill--primary status-pill--command" title="Open System Activity" onClick={() => void setActivePanel("background")}>
          <span className={`status-dot ${hostReady ? "" : "status-dot--offline"}`} /><div><strong>{snapshot.windows.length} open</strong><span>{hostReady ? "System Activity" : "Host unavailable"}</span></div>
        </button>
        <div className="status-meter"><span>CPU</span><strong>{cpuPercent}%</strong><i><b style={{ width: `${cpuPercent}%` }} /></i></div>
        <div className="status-meter"><span>RAM</span><strong>{memoryPercent}%</strong><i><b style={{ width: `${memoryPercent}%` }} /></i></div>
        <button className="status-pill status-pill--command" title="Open network controls" onClick={() => void setActivePanel("quick")}>
          <span className={`status-dot ${controls?.networkStatus === "connected" ? "" : "status-dot--offline"}`} /><div><strong>{controls?.networkName ?? "Network"}</strong><span>{controls?.networkStatus ?? "Unavailable"}</span></div>
        </button>
        <button className="status-audio" title="Open sound controls" onClick={() => void setActivePanel("quick")}><span>{controls?.muted ? "Muted" : `${Math.round((controls?.volume ?? 0) * 100)}%`}</span><small>Audio</small></button>
        <button className="notification-mail-button" title="Open notifications" aria-label={`${unreadNotifications} unread notifications`} onClick={() => void setActivePanel("notifications")}>
          <span className="notification-mail-glyph" />
          {unreadNotifications ? <b>{unreadNotifications > 99 ? "99+" : unreadNotifications}</b> : null}
        </button>
        <GlassButton aria-label="Open PC controls" onClick={() => void setActivePanel("quick")}>Controls</GlassButton>
        <div className="shell-control" ref={menuButtonRef}>
          <GlassButton aria-label="Open ATLAS Shell menu" aria-expanded={shellMenuOpen} onClick={() => setShellMenuOpen(open => !open)}>Menu</GlassButton>
        </div>
      </GlassSurface>
      {shellMenuOpen ? createPortal(
        <div className="shell-control__menu glass glass--level-3" role="menu" ref={menuPanelRef}>
          <header><span className="shell-control__mark">A</span><span><strong>ATLAS Shell</strong><small>{hostReady ? "Windows connected" : "Native host unavailable"}</small></span></header>
          <div className="shell-control__quick">
            <button onClick={() => { setShellMenuOpen(false); void setActivePanel("search"); }}><i data-command="search" /><span>Search</span></button>
            <button onClick={() => { setShellMenuOpen(false); void setActivePanel("switcher"); }}><i data-command="windows" /><span>Windows</span></button>
            <button onClick={() => { setShellMenuOpen(false); void setActivePanel("background"); }}><i data-command="activity" /><span>Activity</span></button>
            <button onClick={() => { setShellMenuOpen(false); void setActivePanel("settings"); }}><i data-command="settings" /><span>Settings</span></button>
          </div>
          <div className="shell-control__actions">
            <button onClick={() => { setShellMenuOpen(false); void runShellAction("showDesktop"); }}><span>Show Desktop</span><small>Hide open windows</small></button>
            <button onClick={() => { setShellMenuOpen(false); void runShellAction("returnToWindows"); }}><span>Return to Windows</span><small>Restore the native taskbar</small></button>
            <button onClick={() => { setShellMenuOpen(false); void runShellAction("restartUi"); }}><span>Restart Shell UI</span><small>Reload the interface</small></button>
            {snapshot.taskbar.temporaryWindowsTrayMode ? <button onClick={() => { setShellMenuOpen(false); void runShellAction("returnToAtlasTaskbar"); }}><span>Return to ATLAS taskbar</span></button> : null}
            <button className="is-danger" onClick={() => { setShellMenuOpen(false); void runShellAction("exit"); }}><span>Exit ATLAS Shell</span><small>Restore Windows and close</small></button>
          </div>
        </div>,
        document.body
      ) : null}
    </header>
  );
}
