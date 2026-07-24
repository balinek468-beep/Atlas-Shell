import { useEffect, useMemo, useState } from "react";
import { GlassButton } from "../../components/glass/GlassButton";
import { ApplicationIcon } from "../../components/applications/ApplicationIcon";
import { GlassSurface } from "../../components/glass/GlassSurface";
import { PanelCloseButton } from "../../components/panels/PanelCloseButton";
import { useShellStore } from "../../stores/shellStore";
import type { AccentTone, DesktopWidgetId } from "../../../types/shell";

type SettingsSection =
  | "appearance"
  | "desktop"
  | "dock"
  | "motion"
  | "performance"
  | "system"
  | "atlas"
  | "publisher"
  | "diagnostics";

const sections: Array<{ id: SettingsSection; label: string }> = [
  { id: "appearance", label: "Appearance" },
  { id: "desktop", label: "Desktop" },
  { id: "dock", label: "Dock" },
  { id: "motion", label: "Motion" },
  { id: "performance", label: "Performance" },
  { id: "system", label: "System" },
  { id: "atlas", label: "ATLAS" },
  { id: "publisher", label: "Publisher" },
  { id: "diagnostics", label: "Diagnostics" }
];

export function SettingsPanel({ initialSection = "appearance" }: { initialSection?: SettingsSection }) {
  const snapshot = useShellStore((state) => state.snapshot);
  const diagnostics = useShellStore((state) => state.diagnostics);
  const updateSettings = useShellStore((state) => state.updateSettings);
  const refreshDiagnostics = useShellStore((state) => state.refreshDiagnostics);
  const setActivePanel = useShellStore((state) => state.setActivePanel);
  const triggerEmergencyRecovery = useShellStore((state) => state.triggerEmergencyRecovery);
  const exitAndRestore = useShellStore((state) => state.exitAndRestore);
  const returnToWindows = useShellStore((state) => state.returnToWindows);
  const launchShortcut = useShellStore((state) => state.launchShortcut);
  const refreshNative = useShellStore((state) => state.refreshNative);
  const runShellAction = useShellStore((state) => state.runShellAction);
  const rebuildIcons = useShellStore((state) => state.rebuildIcons);
  const openIconCache = useShellStore((state) => state.openIconCache);
  const copyIconErrors = useShellStore((state) => state.copyIconErrors);
  const [section, setSection] = useState<SettingsSection>(initialSection);

  useEffect(() => setSection(initialSection), [initialSection]);
  useEffect(() => {
    if (section === "diagnostics") void refreshDiagnostics();
  }, [refreshDiagnostics, section]);

  const settings = snapshot?.state.settings;
  const storagePath = snapshot?.storagePath ?? "";
  const emergencyShortcut = snapshot?.emergencyShortcut ?? "Control+Alt+Shift+F12";
  const atlasStatus = snapshot?.state.atlas;

  const activeContent = useMemo(() => {
    if (!snapshot || !settings) return null;

    if (section === "appearance") {
      return (
        <div className="settings-content">
          <div className="appearance-preview" aria-label="Appearance preview">
            <div className="appearance-preview__sidebar"><i /><i /><i className="is-active" /><i /></div>
            <div className="appearance-preview__canvas"><span /><strong>ATLAS</strong><small>Live workspace preview</small><div><i /><i /><i /></div></div>
          </div>
          <AccentRow value={settings.accentTone} onChange={(value) => updateSettings({ accentTone: value })} />
          <SegmentRow label="Surface Style" value={settings.surfaceStyle} values={["smoked", "clear", "solid"]} onChange={(value) => updateSettings({ surfaceStyle: value as "smoked" | "clear" | "solid" })} />
          <SegmentRow label="Wallpaper" value={settings.wallpaperStyle} values={["obsidian", "silk", "graphite"]} onChange={(value) => updateSettings({ wallpaperStyle: value as "obsidian" | "silk" | "graphite" })} />
          <RangeRow label="Ambient Intensity" value={settings.ambientIntensity} min={0} max={1} step={0.05} onChange={(value) => updateSettings({ ambientIntensity: value })} />
          <RangeRow label="Glass Intensity" value={settings.glassIntensity} min={0} max={1} step={0.05} onChange={(value) => updateSettings({ glassIntensity: value })} />
          <RangeRow label="Surface Opacity" value={settings.surfaceOpacity} min={0.25} max={1} step={0.05} onChange={(value) => updateSettings({ surfaceOpacity: value })} />
          <RangeRow label="Desktop Dimming" value={settings.desktopDimming} min={0} max={0.75} step={0.05} onChange={(value) => updateSettings({ desktopDimming: value })} />
          <RangeRow label="Corner Radius Scale" value={settings.cornerRadiusScale} min={0.7} max={1.4} step={0.05} onChange={(value) => updateSettings({ cornerRadiusScale: value })} />
          <RangeRow label="Icon Size" value={settings.iconSize} min={58} max={104} step={2} onChange={(value) => updateSettings({ iconSize: value })} />
          <RangeRow label="Text Scale" value={settings.textScale} min={0.88} max={1.2} step={0.02} onChange={(value) => updateSettings({ textScale: value })} />
          <SegmentRow label="Cursor" value={settings.cursorStyle} values={["refined", "system"]} onChange={(value) => updateSettings({ cursorStyle: value as "refined" | "system" })} />
          <ToggleRow label="Reduce Transparency" checked={settings.reduceTransparency} onChange={(checked) => updateSettings({ reduceTransparency: checked })} />
        </div>
      );
    }

    if (section === "desktop") {
      const setDesktopWidget = (widget: DesktopWidgetId, enabled: boolean) => {
        const desktopWidgets = enabled
          ? Array.from(new Set([...settings.desktopWidgets, widget]))
          : settings.desktopWidgets.filter(item => item !== widget);
        void updateSettings({ desktopWidgets, showWidgets: desktopWidgets.length > 0 });
      };
      return (
        <div className="settings-content">
          <SegmentRow label="Layout Preset" value={settings.desktopLayoutPreset} values={["focused", "standard", "dense"]} onChange={(value) => updateSettings({ desktopLayoutPreset: value as "focused" | "standard" | "dense" })} />
          <SegmentRow label="Geometry" value={settings.desktopGeometry} values={["soft", "sharp", "technical"]} onChange={(value) => updateSettings({ desktopGeometry: value as "soft" | "sharp" | "technical" })} />
          <SegmentRow label="Widget Surface" value={settings.widgetStyle} values={["glass", "solid", "outline"]} onChange={(value) => updateSettings({ widgetStyle: value as "glass" | "solid" | "outline" })} />
          <SegmentRow label="Widget Layout" value={settings.widgetDensity} values={["mosaic", "stack"]} onChange={(value) => updateSettings({ widgetDensity: value as "mosaic" | "stack" })} />
          <SegmentRow label="Icon Alignment" value={settings.desktopAlignment} values={["left", "right"]} onChange={(value) => updateSettings({ desktopAlignment: value as "left" | "right" })} />
          <SegmentRow label="Grid Density" value={settings.gridDensity} values={["comfortable", "standard", "tight"]} onChange={(value) => updateSettings({ gridDensity: value as "comfortable" | "standard" | "tight" })} />
          <SegmentRow label="Grid Guides" value={settings.gridGuideMode} values={["edit", "always", "off"]} onChange={(value) => updateSettings({ gridGuideMode: value as "edit" | "always" | "off" })} />
          <ToggleRow label="Align to Grid" checked={settings.alignToGrid} onChange={(checked) => updateSettings({ alignToGrid: checked })} />
          <ToggleRow label="Show Desktop Shortcuts" checked={settings.showDesktopShortcuts} onChange={(checked) => updateSettings({ showDesktopShortcuts: checked })} />
          <ToggleRow label="Show Home Widgets" checked={settings.showWidgets} onChange={(checked) => updateSettings({ showWidgets: checked })} />
          <ToggleRow label="Workspace Overview Widget" checked={settings.desktopWidgets.includes("workspace")} onChange={(checked) => setDesktopWidget("workspace", checked)} />
          <ToggleRow label="Live Window HUD Widget" checked={settings.desktopWidgets.includes("windows")} onChange={(checked) => setDesktopWidget("windows", checked)} />
          <ToggleRow label="Continue Working Widget" checked={settings.desktopWidgets.includes("recent")} onChange={(checked) => setDesktopWidget("recent", checked)} />
          <ToggleRow label="Local Controls Widget" checked={settings.desktopWidgets.includes("local-controls")} onChange={(checked) => setDesktopWidget("local-controls", checked)} />
          <ToggleRow label="Calendar Widget" checked={settings.desktopWidgets.includes("calendar")} onChange={(checked) => setDesktopWidget("calendar", checked)} />
          <ToggleRow label="Focus Scenes Widget" checked={settings.desktopWidgets.includes("focus")} onChange={(checked) => setDesktopWidget("focus", checked)} />
          <ToggleRow label="Storage Health Widget" checked={settings.desktopWidgets.includes("storage")} onChange={(checked) => setDesktopWidget("storage", checked)} />
          <ToggleRow label="World Clock Widget" checked={settings.desktopWidgets.includes("clock")} onChange={(checked) => setDesktopWidget("clock", checked)} />
          <ToggleRow label="Performance Telemetry Widget" checked={settings.desktopWidgets.includes("performance")} onChange={(checked) => setDesktopWidget("performance", checked)} />
          <ToggleRow label="Battery Widget" checked={settings.desktopWidgets.includes("battery")} onChange={(checked) => setDesktopWidget("battery", checked)} />
          <ToggleRow label="Network Widget" checked={settings.desktopWidgets.includes("network")} onChange={(checked) => setDesktopWidget("network", checked)} />
          <ToggleRow label="Audio Widget" checked={settings.desktopWidgets.includes("audio")} onChange={(checked) => setDesktopWidget("audio", checked)} />
          <ToggleRow label="System Uptime Widget" checked={settings.desktopWidgets.includes("uptime")} onChange={(checked) => setDesktopWidget("uptime", checked)} />
          <ToggleRow label="Quick Launch Widget" checked={settings.desktopWidgets.includes("quick-launch")} onChange={(checked) => setDesktopWidget("quick-launch", checked)} />
          <ToggleRow label="Notification Digest Widget" checked={settings.desktopWidgets.includes("notifications")} onChange={(checked) => setDesktopWidget("notifications", checked)} />
          <ToggleRow label="ATLAS Core Status Widget" checked={settings.desktopWidgets.includes("atlas-status")} onChange={(checked) => setDesktopWidget("atlas-status", checked)} />
        </div>
      );
    }

    if (section === "dock") {
      return (
        <div className="settings-content">
          <SegmentRow label="Dock Style" value={settings.dockStyle} values={["floating", "edge"]} onChange={(value) => updateSettings({ dockStyle: value as "floating" | "edge" })} />
          <SegmentRow label="Dock Alignment" value={settings.dockAlignment} values={["left", "center", "right"]} onChange={(value) => updateSettings({ dockAlignment: value as "left" | "center" | "right" })} />
          <SegmentRow label="Dock Size" value={settings.dockSize} values={["compact", "expanded"]} onChange={(value) => updateSettings({ dockSize: value as "compact" | "expanded" })} />
          <RangeRow label="Magnification" value={settings.dockMagnification} min={0} max={1} step={0.05} onChange={(value) => updateSettings({ dockMagnification: value })} />
          <ToggleRow label="Auto-hide Dock" checked={settings.dockAutoHide} onChange={(checked) => updateSettings({ dockAutoHide: checked })} />
          <ToggleRow label="Dock Labels" checked={settings.showDockLabels} onChange={(checked) => updateSettings({ showDockLabels: checked })} />
        </div>
      );
    }

    if (section === "motion") {
      return (
        <div className="settings-content">
          <RangeRow label="Motion Intensity" value={settings.motionIntensity} min={0} max={1} step={0.05} onChange={(value) => updateSettings({ motionIntensity: value })} />
          <ToggleRow label="Reduce Motion" checked={settings.reduceMotion} onChange={(checked) => updateSettings({ reduceMotion: checked })} />
          <ToggleRow label="Ambient Animation" checked={settings.ambientAnimation} onChange={(checked) => updateSettings({ ambientAnimation: checked })} />
          <ToggleRow label="Cursor Lighting" checked={settings.cursorLighting} onChange={(checked) => updateSettings({ cursorLighting: checked })} />
        </div>
      );
    }

    if (section === "performance") {
      return (
        <div className="settings-content">
          <SegmentRow label="Profile" value={settings.performanceProfile} values={["high-quality", "balanced", "performance"]} onChange={(value) => updateSettings({ performanceProfile: value as "high-quality" | "balanced" | "performance" })} />
          <div className="settings-row"><span>Hardware Acceleration</span><strong>Electron default</strong></div>
          <ToggleRow label="Diagnostics Overlay" checked={settings.diagnosticsOverlay} onChange={(checked) => updateSettings({ diagnosticsOverlay: checked })} />
        </div>
      );
    }

    if (section === "system") {
      return (
        <div className="settings-content">
          <ToggleRow label="Start ATLAS Shell with Windows" checked={settings.startWithWindows} onChange={(checked) => updateSettings({ startWithWindows: checked })} />
          <ToggleRow label="Custom Taskbar Mode" checked={settings.hideWindowsTaskbar} onChange={(checked) => updateSettings({ hideWindowsTaskbar: checked })} />
          <div className="settings-row"><span>Launcher Shortcut</span><strong>Ctrl + Alt + Space {snapshot.nativeHost.globalShortcuts.launcher ? "· registered" : "· unavailable"}</strong></div>
          <div className="settings-row"><span>Window Switcher Shortcut</span><strong>Ctrl + Alt + W {snapshot.nativeHost.globalShortcuts.switcher ? "· registered" : "· unavailable"}</strong></div>
          <div className="settings-row"><span>Emergency Shortcut</span><strong>{emergencyShortcut}</strong></div>
          <div className="settings-row"><span>Updates</span><strong>{snapshot.update.message}</strong></div>
          <p className="muted">Custom Taskbar Mode is off by default. It is armed only after the Shell dock is visible; an unclean startup restores Windows before the desktop loads.</p>
          <div className="button-row">
            <GlassButton tone="quiet" onClick={() => void window.atlasShell.checkForUpdates().then(status => useShellStore.getState().setToast(status.message))}>Check for updates</GlassButton>
            {snapshot.update.state === "ready" ? <GlassButton onClick={() => void window.atlasShell.installUpdate()}>Restart and install</GlassButton> : null}
            <GlassButton onClick={() => void returnToWindows()}>Open Normal Windows Desktop</GlassButton>
            <GlassButton tone="quiet" onClick={() => void runShellAction("restartUi")}>Restart Shell UI</GlassButton>
            {snapshot.taskbar.temporaryWindowsTrayMode
              ? <GlassButton tone="quiet" onClick={() => void runShellAction("returnToAtlasTaskbar")}>Return to ATLAS taskbar</GlassButton>
              : <GlassButton tone="quiet" onClick={() => void runShellAction("showWindowsTray")}>Show Windows tray temporarily</GlassButton>}
            <GlassButton tone="quiet" onClick={() => void triggerEmergencyRecovery()}>Emergency Recovery</GlassButton>
            <GlassButton tone="danger" onClick={() => void exitAndRestore()}>Exit Shell</GlassButton>
          </div>
        </div>
      );
    }

    if (section === "atlas") {
      return (
        <div className="settings-content">
          <div className="settings-row"><span>Connection State</span><strong>{atlasStatus?.state ?? "offline"}</strong></div>
          <div className="settings-row"><span>Capabilities</span><strong>{atlasStatus ? Object.entries(atlasStatus.capabilities).filter(([, enabled]) => enabled).map(([name]) => name).join(", ") || "None reported" : "None reported"}</strong></div>
          <label className="input-row"><span>Local Endpoint</span><input value={settings.atlasEndpoint} onChange={(event) => void updateSettings({ atlasEndpoint: event.target.value })} /></label>
          <ToggleRow label="Automatic Connection" checked={settings.atlasAutoConnect} onChange={(checked) => updateSettings({ atlasAutoConnect: checked })} />
          <div className="button-row">
            <GlassButton onClick={() => void window.atlasShell.connectAtlas(settings.atlasEndpoint)}>Reconnect</GlassButton>
            <GlassButton tone="quiet" onClick={() => void launchShortcut("atlas")}>Launch ATLAS</GlassButton>
          </div>
          <p className="muted">ATLAS Shell starts and remains usable without the main ATLAS process.</p>
        </div>
      );
    }

    if (section === "publisher") {
      return <PublisherSettings />;
    }

    return (
      <div className="settings-content">
        <div className="diagnostics-identity"><ApplicationIcon src={snapshot.shellApplication.iconDataUrl} name="ATLAS Shell" /><div><strong>ATLAS Shell</strong><span>{snapshot.shellApplication.runtimeState} · PID {snapshot.shellApplication.processId}</span></div></div>
        <div className="settings-row"><span>Shell Version</span><strong>{snapshot.appVersion}</strong></div>
        <div className="settings-row"><span>Storage Path</span><strong title={storagePath}>{storagePath}</strong></div>
        <div className="settings-row"><span>Native Host</span><strong>{snapshot.nativeHost.connection}{diagnostics?.nativeHostVersion ? ` · ${diagnostics.nativeHostVersion}` : ""}</strong></div>
        <div className="settings-row"><span>Pipe Security</span><strong>{snapshot.nativeHost.pipeSecurity ?? "Connection unavailable"}</strong></div>
        <div className="settings-row"><span>Application Index</span><strong>{diagnostics ? `${diagnostics.applicationIndexStatus} · ${diagnostics.detectedApplicationCount} apps` : `${snapshot.applications.length} apps`}</strong></div>
        <div className="settings-row"><span>Tracked Windows</span><strong>{diagnostics?.trackedWindowCount ?? snapshot.windows.length}</strong></div>
        <div className="settings-row"><span>Custom Taskbar</span><strong>{diagnostics?.customTaskbarState ?? (snapshot.taskbar.hidden ? "active" : "inactive")}</strong></div>
        <div className="settings-row"><span>Windows Taskbar</span><strong>{diagnostics?.windowsTaskbarState ?? (snapshot.taskbar.windowsTaskbarVisible ? "visible" : "hidden")}</strong></div>
        <div className="settings-row"><span>Recovery State</span><strong>{diagnostics?.recoveryState ?? (snapshot.taskbar.recoveryArmed ? "armed" : "clean")}</strong></div>
        <div className="settings-row"><span>Alt+F1 Shortcut Registered</span><strong>{diagnostics ? (diagnostics.altF1ShortcutRegistered ? "yes" : "no") : "Refresh available"}</strong></div>
        <div className="settings-row"><span>Fallback Emergency Shortcut</span><strong>{diagnostics ? `${diagnostics.fallbackEmergencyShortcut}: ${diagnostics.fallbackEmergencyShortcutRegistered ? "yes" : "no"}` : "Refresh available"}</strong></div>
        <div className="settings-row"><span>Existing Recovery Shortcut Registered</span><strong>{diagnostics ? (diagnostics.existingRecoveryShortcutRegistered ? "yes" : "no") : "Refresh available"}</strong></div>
        <div className="settings-row"><span>Last Recovery Trigger</span><strong>{diagnostics?.lastRecoveryTrigger ?? "None"}</strong></div>
        <div className="settings-row"><span>Last Recovery Result</span><strong>{diagnostics?.lastRecoveryResult ?? "None"}</strong></div>
        <div className="settings-row"><span>Taskbar Restoration Result</span><strong>{diagnostics?.taskbarRestorationResult ?? "None"}</strong></div>
        <div className="settings-row"><span>Update Channel</span><strong>{diagnostics ? `${diagnostics.updateStatus}${diagnostics.updateChannelConfigured ? "" : " (not configured)"}` : "Refresh available"}</strong></div>
        <div className="settings-row"><span>Global Shortcuts</span><strong>{diagnostics ? Object.entries(diagnostics.globalShortcutStatus).map(([name, ready]) => `${name} ${ready ? "ready" : "failed"}`).join(" · ") : "Refresh available"}</strong></div>
        <div className="settings-row"><span>Last Native Error</span><strong>{diagnostics?.lastNativeError ?? snapshot.nativeHost.lastError ?? "None"}</strong></div>
        <div className="settings-row"><span>Icon Cache</span><strong title={diagnostics?.iconCachePath}>{diagnostics ? `${diagnostics.cachedIconVariantCount} variants` : "Refresh available"}</strong></div>
        <div className="settings-row"><span>Icon Extraction Errors</span><strong>{diagnostics?.iconExtractionErrorCount ?? "Refresh available"}</strong></div>
        <div className="settings-row"><span>Unresolved App Identities</span><strong title={diagnostics?.unresolvedApplicationIdentities.join("\n")}>{diagnostics?.unresolvedApplicationIdentities.length ?? "Refresh available"}</strong></div>
        <div className="settings-row"><span>Logs</span><strong title={diagnostics?.logsPath}>{diagnostics?.logsPath ?? "Refresh to resolve"}</strong></div>
        <div className="settings-row"><span>Last Stable Layout</span><strong>{new Date(snapshot.state.lastStableLayoutSavedAt).toLocaleString()}</strong></div>
        <div className="settings-row"><span>Recovery History</span><strong>{snapshot.state.recoveryLog.length}</strong></div>
        <div className="settings-row"><span>Diagnostics Snapshot</span><strong>{diagnostics ? diagnostics.platform : "Refresh available"}</strong></div>
        <div className="button-row"><GlassButton onClick={() => void refreshDiagnostics()}>Refresh Diagnostics</GlassButton><GlassButton tone="quiet" onClick={() => void refreshNative()}>Reconnect &amp; reindex</GlassButton><GlassButton tone="quiet" onClick={() => void rebuildIcons("missing")}>Rebuild missing icons</GlassButton><GlassButton tone="quiet" onClick={() => void rebuildIcons("all")}>Rebuild all application icons</GlassButton><GlassButton tone="quiet" onClick={() => void openIconCache()}>Open icon cache folder</GlassButton><GlassButton tone="quiet" onClick={() => void copyIconErrors()}>Copy icon extraction errors</GlassButton><GlassButton tone="quiet" onClick={() => void returnToWindows()}>Restore Windows desktop</GlassButton></div>
      </div>
    );
  }, [atlasStatus?.state, copyIconErrors, diagnostics, emergencyShortcut, exitAndRestore, launchShortcut, openIconCache, rebuildIcons, refreshDiagnostics, refreshNative, returnToWindows, runShellAction, section, settings, snapshot, storagePath, triggerEmergencyRecovery, updateSettings]);

  if (!snapshot || !settings) return null;

  return (
    <GlassSurface level={3} className="settings-panel panel-enter" role="dialog" ariaLabel="ATLAS Shell Settings">
      <div className="panel-heading">
        <div><p className="eyebrow">ATLAS Shell</p><h2>Settings</h2></div>
        <PanelCloseButton onClick={() => void setActivePanel(null)} label="Close settings" />
      </div>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {sections.filter(item => item.id !== "publisher" || snapshot.publisher.enabled).map((item) => (
            <button key={item.id} className={section === item.id ? "is-active" : ""} onClick={() => setSection(item.id)}>{item.label}</button>
          ))}
        </nav>
        {activeContent}
      </div>
    </GlassSurface>
  );
}

function PublisherSettings() {
  const snapshot = useShellStore(state => state.snapshot);
  const setToast = useShellStore(state => state.setToast);
  const [token, setToken] = useState("");
  const [notificationTitle, setNotificationTitle] = useState("ATLAS Shell news");
  const [notificationMessage, setNotificationMessage] = useState("");
  const [releaseVersion, setReleaseVersion] = useState(snapshot?.appVersion ?? "0.1.0");
  const [releaseTitle, setReleaseTitle] = useState("ATLAS Shell update");
  const [releaseNotes, setReleaseNotes] = useState("");
  const [releaseNotification, setReleaseNotification] = useState("");
  const publisher = snapshot?.publisher;
  const busy = publisher?.busy ?? false;

  const perform = async (operation: () => Promise<unknown>, success: string) => {
    try {
      await operation();
      setToast(success);
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    }
  };

  return (
    <div className="settings-content publisher-settings">
      <div className="publisher-hero">
        <div><p className="eyebrow">Private control room</p><h3>Publish to friends</h3><span>{publisher?.repository}</span></div>
        <strong className={publisher?.tokenConfigured ? "is-ready" : ""}>{publisher?.tokenConfigured ? "GitHub ready" : "Token required"}</strong>
      </div>
      <p className="muted">This section exists only on the publisher computer. The GitHub token is encrypted for the current Windows account and is never included in builds.</p>
      <section className="publisher-block">
        <header><strong>GitHub access</strong><span>Fine-grained token with Contents: read and write</span></header>
        <label className="publisher-field"><span>Personal access token</span><input type="password" value={token} placeholder="github_pat_..." autoComplete="off" onChange={event => setToken(event.target.value)} /></label>
        <div className="button-row"><GlassButton disabled={busy || token.length < 20} onClick={() => void perform(async () => { await window.atlasShell.publisherSaveToken(token); setToken(""); }, "GitHub token verified and encrypted.")}>Verify and save token</GlassButton></div>
      </section>
      <section className="publisher-block">
        <header><strong>Developer notification</strong><span>Appears in the ATLAS inbox without an app update</span></header>
        <label className="publisher-field"><span>Title</span><input value={notificationTitle} onChange={event => setNotificationTitle(event.target.value)} /></label>
        <label className="publisher-field"><span>Message</span><textarea rows={3} value={notificationMessage} onChange={event => setNotificationMessage(event.target.value)} /></label>
        <div className="button-row"><GlassButton disabled={busy || !publisher?.tokenConfigured || !notificationMessage.trim()} onClick={() => void perform(() => window.atlasShell.publisherPublishNotification({ title: notificationTitle, message: notificationMessage, level: "info" }), "Developer notification published.")}>Send notification</GlassButton></div>
      </section>
      <section className="publisher-block publisher-block--release">
        <header><strong>Release update</strong><span>Builds installer, commits source and uploads GitHub Release assets</span></header>
        <div className="publisher-fields-row">
          <label className="publisher-field"><span>Version</span><input value={releaseVersion} placeholder="0.2.0" onChange={event => setReleaseVersion(event.target.value)} /></label>
          <label className="publisher-field"><span>Release title</span><input value={releaseTitle} onChange={event => setReleaseTitle(event.target.value)} /></label>
        </div>
        <label className="publisher-field"><span>What's changed</span><textarea rows={5} value={releaseNotes} onChange={event => setReleaseNotes(event.target.value)} /></label>
        <label className="publisher-field"><span>Inbox announcement (optional)</span><textarea rows={2} value={releaseNotification} onChange={event => setReleaseNotification(event.target.value)} /></label>
        <div className="publisher-release-status"><span>{publisher?.message}</span><strong>{busy ? "Working..." : "Idle"}</strong></div>
        <div className="button-row">
          <GlassButton disabled={busy || !publisher?.tokenConfigured || !releaseNotes.trim()} onClick={() => {
            if (!window.confirm(`Publish ATLAS Shell ${releaseVersion} to all users?`)) return;
            void perform(
              () => window.atlasShell.publisherPublishRelease({ version: releaseVersion, title: releaseTitle, notes: releaseNotes, notificationMessage: releaseNotification || undefined }),
              `ATLAS Shell ${releaseVersion} published.`
            );
          }}>Build and push update</GlassButton>
        </div>
      </section>
    </div>
  );
}

function ToggleRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void | Promise<void> }) {
  return (
    <label className="toggle-row">
      <span>{label}</span>
      <input type="checkbox" checked={checked} onChange={(event) => void onChange(event.target.checked)} />
    </label>
  );
}

function RangeRow({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (value: number) => void | Promise<void> }) {
  return (
    <label className="range-control">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(event) => void onChange(Number(event.target.value))} />
      <strong>{Number.isInteger(value) ? value : value.toFixed(2)}</strong>
    </label>
  );
}

function SegmentRow({ label, value, values, onChange }: { label: string; value: string; values: string[]; onChange: (value: string) => void | Promise<void> }) {
  return (
    <div className="settings-row settings-row--segmented">
      <span>{label}</span>
      <div className="segmented">
        {values.map((item) => (
          <button key={item} className={value === item ? "is-active" : ""} onClick={() => void onChange(item)}>{item}</button>
        ))}
      </div>
    </div>
  );
}

function AccentRow({ value, onChange }: { value: AccentTone; onChange: (value: AccentTone) => void | Promise<void> }) {
  const tones: Array<{ id: AccentTone; label: string }> = [
    { id: "ivory", label: "Cyan" },
    { id: "frost", label: "Ice" },
    { id: "sage", label: "Mint" },
    { id: "rose", label: "Rose" }
  ];
  return (
    <div className="settings-row accent-row">
      <span>Accent</span>
      <div>
        {tones.map(tone => (
          <button key={tone.id} className={value === tone.id ? "is-active" : ""} title={tone.label} aria-label={`${tone.label} accent`} onClick={() => void onChange(tone.id)}>
            <i data-tone={tone.id} />
          </button>
        ))}
      </div>
    </div>
  );
}
