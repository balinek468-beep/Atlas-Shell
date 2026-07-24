import { useMemo, useState } from "react";
import { GlassButton } from "../../components/glass/GlassButton";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { PanelCloseButton } from "../../components/panels/PanelCloseButton";
import { useShellStore } from "../../stores/shellStore";
import type { ShellNotification } from "../../../types/shell";

type Filter = "all" | ShellNotification["source"];

export function NotificationCenter() {
  const setActivePanel = useShellStore((state) => state.setActivePanel);
  const snapshot = useShellStore((state) => state.snapshot);
  const runShellAction = useShellStore((state) => state.runShellAction);
  const setToast = useShellStore((state) => state.setToast);
  const [filter, setFilter] = useState<Filter>("all");
  const notifications = snapshot?.state.notifications ?? [];
  const visible = useMemo(
    () => filter === "all" ? notifications : notifications.filter(item => item.source === filter),
    [filter, notifications]
  );
  const unread = notifications.filter(item => !item.read).length;

  const run = async (operation: () => Promise<unknown>, success: string) => {
    try {
      await operation();
      setToast(success);
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <GlassSurface level={2} className="side-panel notification-center panel-enter" role="dialog" ariaLabel="Notification center">
      <div className="panel-heading">
        <div><p className="eyebrow">Inbox</p><h2>Notifications</h2><span className="panel-subtitle">{unread ? `${unread} unread` : "You're all caught up"}</span></div>
        <PanelCloseButton onClick={() => void setActivePanel(null)} label="Close notifications" />
      </div>
      <div className="notification-toolbar">
        <div className="segmented" aria-label="Notification filter">
          {(["all", "system", "developer", "update"] as Filter[]).map(item => (
            <button key={item} className={filter === item ? "is-active" : ""} onClick={() => setFilter(item)}>
              {item === "all" ? "All" : item === "developer" ? "ATLAS" : item[0].toUpperCase() + item.slice(1)}
            </button>
          ))}
        </div>
        <button className="notification-text-action" disabled={!unread} onClick={() => void run(() => window.atlasShell.markAllNotificationsRead(), "All notifications marked as read.")}>Mark all read</button>
      </div>
      <div className="notification-list">
        {visible.length === 0 ? (
          <div className="notification-empty"><span className="notification-mail-glyph" /><strong>No notifications here</strong><p>System, update and developer messages will appear in this inbox.</p></div>
        ) : visible.map(item => (
          <button
            key={item.id}
            className={`notification-item notification-item--${item.level}${item.read ? "" : " is-unread"}`}
            onClick={() => void run(() => window.atlasShell.markNotificationRead(item.id), "Notification marked as read.")}
          >
            <i className="notification-item__dot" />
            <span className="notification-item__body">
              <span className="notification-item__meta"><b>{item.source === "developer" ? "ATLAS DEV" : item.source.toUpperCase()}</b><time>{new Date(item.time).toLocaleString()}</time></span>
              <strong>{item.title}</strong>
              <span>{item.message}</span>
            </span>
          </button>
        ))}
      </div>
      <div className="notification-footer">
        <GlassButton tone="quiet" onClick={() => void run(() => window.atlasShell.refreshNotifications(), "Developer notifications refreshed.")}>Refresh</GlassButton>
        <GlassButton onClick={() => void run(
          () => window.atlasShell.systemAction({ type: "openNotificationCenter" }),
          "Windows Notification Center opened."
        )}>Windows notifications</GlassButton>
        {snapshot?.taskbar.temporaryWindowsTrayMode
          ? <GlassButton tone="quiet" onClick={() => void runShellAction("returnToAtlasTaskbar")}>ATLAS taskbar</GlassButton>
          : <GlassButton tone="quiet" onClick={() => void runShellAction("showWindowsTray")}>Windows tray</GlassButton>}
      </div>
    </GlassSurface>
  );
}
