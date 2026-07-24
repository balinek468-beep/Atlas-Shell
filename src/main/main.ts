import {
  app,
  BrowserWindow,
  clipboard,
  Menu,
  Tray,
  dialog,
  globalShortcut,
  ipcMain as electronIpcMain,
  nativeImage,
  screen,
  type IpcMainInvokeEvent,
  type OpenDialogOptions
} from "electron";
import path from "node:path";
import { writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import { autoUpdater } from "electron-updater";
import type {
  DesktopPosition,
  BackgroundApplication,
  BackgroundApplicationAction,
  BackgroundApplicationsSnapshot,
  CleanupMode,
  DiscoveredApplication,
  DockPanelId,
  FileManagerDrive,
  FileManagerEntry,
  FileManagerHome,
  FileOperation,
  LaunchResult,
  IconCacheDiagnostics,
  NativeActionResult,
  PublisherStatus,
  ShellDiagnosticInfo,
  ShellEvent,
  ShellNotification,
  ShellRecoveryEntry,
  ShellSystemApplication,
  ShellSettings,
  ShellSnapshot,
  ShellState,
  SystemControlSnapshot,
  TrackedWindow,
  UpdateRuntimeStatus
} from "../types/shell";
import {
  bindShortcutToApplication,
  candidatesForShortcut,
  launchBoundShortcut,
  refreshShortcutBindings
} from "./services/appLauncher";
import { NativeHostClient } from "./services/nativeHostClient";
import { RecoveryService } from "./services/recoveryService";
import { ShellStorage, createDefaultShellState } from "./services/shellStorage";
import { TaskbarService } from "./services/taskbarService";
import { CleanupService } from "./services/cleanupService";
import { AtlasCoreService } from "./services/atlasCoreService";
import { PublisherService } from "./services/publisherService";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rendererPath = path.join(__dirname, "../renderer/index.html");
const preloadPath = path.join(__dirname, "../preload/preload.cjs");
const shellIconPath = path.join(app.getAppPath(), "assets", "atlas-shell-icon.png");
const desktopMode = process.env.ATLAS_SHELL_DESKTOP === "1" || (app.isPackaged && !process.argv.includes("--windowed"));
const developmentMode = !desktopMode;
const emergencyShortcut = "Control+Alt+Shift+F12";
const fastEmergencyShortcut = "Alt+F1";
const fallbackEmergencyShortcut = "Control+Alt+Shift+F11";
const launcherShortcut = "Control+Alt+Space";
const switcherShortcut = "Control+Alt+W";

app.setName("ATLAS Shell");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
if (!app.requestSingleInstanceLock()) app.quit();

const shellRoot = app.isPackaged ? path.dirname(app.getPath("exe")) : process.cwd();
const atlasRepoRoot = path.resolve(shellRoot, "..");
const storage = ShellStorage.create(atlasRepoRoot);
const nativeHost = new NativeHostClient();
const recoveryService = new RecoveryService(path.join(app.getPath("userData"), "recovery.log"));
const taskbarService = new TaskbarService(nativeHost, path.join(app.getPath("userData"), "taskbar-recovery.json"));
const cleanupService = new CleanupService();
const atlasCoreService = new AtlasCoreService();
const publisherService = new PublisherService();

let mainWindow: BrowserWindow | null = null;
let fileManagerWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let storageReady = false;
let shellReady = false;
let applicationIndexStatus = "not-started";
let applications: DiscoveredApplication[] = [];
let windows: TrackedWindow[] = [];
let systemControls: SystemControlSnapshot | null = null;
let nativeRefreshInFlight = false;
let systemRefreshInFlight = false;
let systemRefreshTimer: NodeJS.Timeout | null = null;
let altF1ShortcutRegistered = false;
let fallbackEmergencyShortcutRegistered = false;
let emergencyExitPromise: Promise<void> | null = null;
let gracefulShutdownPromise: Promise<void> | null = null;
let gracefulShutdownComplete = false;
let lastRecoveryTrigger: string | null = null;
let lastRecoveryResult: string | null = null;
let taskbarRestorationResult: string | null = null;
let iconDiagnostics: IconCacheDiagnostics = { cachePath: "", cachedVariantCount: 0, extractionErrorCount: 0, extractionErrors: [] };
let unresolvedApplicationIdentities: string[] = [];
let updateStatus: UpdateRuntimeStatus = {
  state: app.isPackaged ? "idle" : "disabled",
  message: app.isPackaged ? "Update service is starting." : "Updates are available in packaged builds.",
  currentVersion: app.getVersion(),
  availableVersion: null,
  progressPercent: null
};
let updateTimer: NodeJS.Timeout | null = null;
let notificationTimer: NodeJS.Timeout | null = null;

const trustedFileRendererUrl = new URL(pathToFileURL(rendererPath).href);
const trustedDevelopmentOrigin = (() => {
  if (app.isPackaged || !process.env.ELECTRON_RENDERER_URL) return null;
  try {
    const url = new URL(process.env.ELECTRON_RENDERER_URL);
    const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
    return url.protocol === "http:" && loopbackHosts.has(url.hostname) ? url.origin : null;
  } catch {
    return null;
  }
})();

const isTrustedRendererUrl = (candidateUrl: string): boolean => {
  try {
    const candidate = new URL(candidateUrl);
    if (candidate.protocol === "file:") {
      return candidate.origin === trustedFileRendererUrl.origin &&
        decodeURIComponent(candidate.pathname).toLocaleLowerCase() === decodeURIComponent(trustedFileRendererUrl.pathname).toLocaleLowerCase();
    }
    return trustedDevelopmentOrigin !== null && candidate.origin === trustedDevelopmentOrigin;
  } catch {
    return false;
  }
};

const assertTrustedIpcSender = (event: IpcMainInvokeEvent): void => {
  const senderWindow = BrowserWindow.fromWebContents(event.sender);
  const trustedWindow = senderWindow &&
    !senderWindow.isDestroyed() &&
    (senderWindow === mainWindow || senderWindow === fileManagerWindow);
  const trustedFrame = event.senderFrame !== null &&
    event.senderFrame === event.sender.mainFrame &&
    isTrustedRendererUrl(event.senderFrame.url);
  if (!trustedWindow || !trustedFrame) {
    throw new Error("Blocked IPC request from an untrusted renderer.");
  }
};

const ipcMain = {
  handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: any[]) => unknown) {
    electronIpcMain.handle(channel, (event, ...args) => {
      assertTrustedIpcSender(event);
      return listener(event, ...args);
    });
  }
};

const updateStatusMessage = (patch: Partial<UpdateRuntimeStatus>): void => {
  updateStatus = { ...updateStatus, ...patch };
  sendEvent({ type: "update-status", status: updateStatus });
  if (storageReady) broadcastState();
};

const appendNotification = async (
  notification: Omit<ShellNotification, "id" | "time" | "read"> & Partial<Pick<ShellNotification, "id" | "time" | "read">>
): Promise<ShellNotification> => {
  const item: ShellNotification = {
    ...notification,
    id: notification.id ?? `${notification.source}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    time: notification.time ?? Date.now(),
    read: notification.read ?? false
  };
  await storage.update(state => ({
    ...state,
    notifications: [item, ...state.notifications.filter(existing => existing.id !== item.id)].slice(0, 200)
  }));
  broadcastState();
  return item;
};

const refreshDeveloperNotifications = async (): Promise<void> => {
  if (!storageReady) return;
  try {
    const response = await fetch(`https://raw.githubusercontent.com/balinek468-beep/Atlas-Shell/main/notifications.json?t=${Date.now()}`, {
      signal: AbortSignal.timeout(8000),
      headers: { accept: "application/json" }
    });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}.`);
    const payload = await response.json() as { notifications?: ShellNotification[] };
    const remote = Array.isArray(payload.notifications) ? payload.notifications : [];
    const current = storage.getState();
    const readById = new Map(current.notifications.map(item => [item.id, item.read]));
    const merged = [
      ...remote.map(item => ({ ...item, source: "developer" as const, read: readById.get(item.id) ?? false })),
      ...current.notifications.filter(item => item.source !== "developer")
    ].sort((a, b) => b.time - a.time).slice(0, 200);
    if (JSON.stringify(merged) !== JSON.stringify(current.notifications)) {
      await storage.save({ ...current, notifications: merged });
      broadcastState();
    }
  } catch (error) {
    console.warn("[atlas-shell notifications]", compactError(error));
  }
};

const checkForUpdates = async (): Promise<UpdateRuntimeStatus> => {
  if (!app.isPackaged) {
    updateStatusMessage({ state: "disabled", message: "Update checks are disabled in development." });
    return updateStatus;
  }
  if (process.env.PORTABLE_EXECUTABLE_FILE) {
    updateStatusMessage({ state: "portable-manual", message: "Portable builds update by downloading the latest release." });
    return updateStatus;
  }
  try {
    await autoUpdater.checkForUpdates();
  } catch (error) {
    updateStatusMessage({ state: "error", message: compactError(error), progressPercent: null });
  }
  return updateStatus;
};

const configureUpdates = (): void => {
  if (!app.isPackaged || process.env.PORTABLE_EXECUTABLE_FILE) {
    void checkForUpdates();
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("checking-for-update", () => updateStatusMessage({ state: "checking", message: "Checking GitHub Releases...", progressPercent: null }));
  autoUpdater.on("update-available", info => {
    updateStatusMessage({ state: "available", message: `ATLAS Shell ${info.version} is available. Downloading...`, availableVersion: info.version });
    void appendNotification({ source: "update", level: "info", title: "Update available", message: `ATLAS Shell ${info.version} is downloading.` });
  });
  autoUpdater.on("download-progress", progress => updateStatusMessage({ state: "downloading", message: `Downloading update ${Math.round(progress.percent)}%`, progressPercent: progress.percent }));
  autoUpdater.on("update-not-available", info => updateStatusMessage({ state: "current", message: "ATLAS Shell is up to date.", availableVersion: info.version, progressPercent: null }));
  autoUpdater.on("update-downloaded", info => {
    updateStatusMessage({ state: "ready", message: `ATLAS Shell ${info.version} is ready to install.`, availableVersion: info.version, progressPercent: 100 });
    void appendNotification({ source: "update", level: "success", title: "Update ready", message: `Version ${info.version} will install after restart.` });
  });
  autoUpdater.on("error", error => {
    updateStatusMessage({ state: "error", message: compactError(error), progressPercent: null });
    console.error("[atlas-shell updater]", error);
  });
  void checkForUpdates();
  updateTimer = setInterval(() => void checkForUpdates(), 6 * 60 * 60 * 1000);
};

const positionSchema = z.object({
  shortcutId: z.string().min(1).max(80),
  position: z.object({ column: z.number().int().min(0).max(16), row: z.number().int().min(0).max(16) })
});
const folderPositionSchema = z.object({
  folderId: z.string().min(1).max(80),
  position: z.object({ column: z.number().int().min(0).max(16), row: z.number().int().min(0).max(16) })
});
const shortcutIdSchema = z.object({ shortcutId: z.string().min(1).max(80) });
const applicationIdSchema = z.object({ applicationId: z.string().regex(/^[a-f0-9]{24}$/) });
const bindTargetSchema = z.object({ shortcutId: z.string().min(1).max(80), applicationId: z.string().regex(/^[a-f0-9]{24}$/), launch: z.boolean().optional() });
const dockPanelSchema = z.object({
  panel: z.enum(["home", "apps", "search", "media", "devices", "notifications", "background", "atlas", "quick", "settings", "diagnostics", "switcher"]).nullable()
});
const folderSchema = z.object({
  name: z.string().trim().min(1).max(48).default("New Folder"),
  position: z.object({ column: z.number().int().min(0).max(16), row: z.number().int().min(0).max(16) }).optional(),
  applicationIdentityKeys: z.array(z.string().min(3).max(1024)).max(80).default([]),
  shortcutIds: z.array(z.string().min(1).max(80)).max(80).default([])
});
const updateFolderSchema = z.object({
  folderId: z.string().min(1).max(80),
  name: z.string().trim().min(1).max(48),
  applicationIdentityKeys: z.array(z.string().min(3).max(1024)).max(80),
  shortcutIds: z.array(z.string().min(1).max(80)).max(80)
});
const folderIdSchema = z.object({ folderId: z.string().min(1).max(80) });
const renameShortcutSchema = z.object({ shortcutId: z.string().min(1).max(80), name: z.string().trim().min(1).max(48) });
const booleanShortcutSchema = z.object({ shortcutId: z.string().min(1).max(80), value: z.boolean() });
const windowActionSchema = z.object({ handle: z.string().regex(/^0x[0-9A-F]+$/i), action: z.enum(["activate", "minimize", "maximize", "restore", "close"]) });
const listFilesSchema = z.object({ path: z.string().min(3).max(32767), includeHidden: z.boolean() });
const filePathSchema = z.object({ path: z.string().min(3).max(32767) });
const fileOperationSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("createFolder"), parentPath: z.string().min(3).max(32767), name: z.string().min(1).max(255) }),
  z.object({ type: z.literal("rename"), source: z.string().min(3).max(32767), destination: z.string().min(1).max(255) }),
  z.object({ type: z.enum(["copy", "move"]), source: z.string().min(3).max(32767), destination: z.string().min(3).max(32767) }),
  z.object({ type: z.enum(["duplicate", "properties", "open", "openInExplorer"]), path: z.string().min(3).max(32767) }),
  z.object({ type: z.literal("delete"), paths: z.array(z.string().min(3).max(32767)).min(1).max(200), permanent: z.boolean() })
]);
const systemActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("setVolume"), volume: z.number().min(0).max(1) }),
  z.object({ type: z.literal("setMute"), muted: z.boolean() }),
  z.object({ type: z.literal("setAudioDevice"), deviceId: z.string().min(1).max(512) }),
  z.object({ type: z.literal("mediaControl"), action: z.enum(["previous", "playPause", "next"]) }),
  z.object({ type: z.literal("openNotificationCenter") }),
  z.object({ type: z.literal("openSettings"), destination: z.enum(["sound", "display", "network", "bluetooth", "power", "apps"]) }),
  z.object({ type: z.literal("openTool"), tool: z.enum(["fileExplorer", "taskManager", "controlPanel", "startupApps", "storage"]) })
]);
const powerSchema = z.object({ action: z.enum(["lock", "sleep", "signOut", "restart", "shutdown"]) });
const backgroundActionSchema = z.object({
  applicationId: z.string().regex(/^[a-z0-9:-]{3,96}$/i),
  action: z.enum(["open", "close", "endTask", "openLocation", "properties", "disableStartup"])
});
const iconRebuildSchema = z.object({ mode: z.enum(["missing", "all"]) });
const cleanupModeSchema = z.object({ mode: z.enum(["safe", "standard", "thorough"]) });
const shellActionSchema = z.object({
  action: z.enum(["showDesktop", "openSettings", "openDiagnostics", "restartUi", "returnToWindows", "exit", "showWindowsTray", "returnToAtlasTaskbar"])
});
const rendererErrorSchema = z.object({
  scope: z.string().trim().min(1).max(80),
  message: z.string().trim().min(1).max(2000),
  stack: z.string().max(8000).optional()
});
const atlasConnectSchema = z.object({ endpoint: z.string().trim().url().max(240) });
const notificationIdSchema = z.object({ id: z.string().min(1).max(160) });
const publisherTokenSchema = z.object({ token: z.string().trim().min(20).max(500) });
const publisherNotificationSchema = z.object({
  title: z.string().trim().min(1).max(120),
  message: z.string().trim().min(1).max(4000),
  level: z.enum(["info", "success", "warning", "critical"])
});
const publisherReleaseSchema = z.object({
  version: z.string().regex(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/),
  title: z.string().trim().min(1).max(120),
  notes: z.string().trim().min(1).max(20000),
  notificationMessage: z.string().trim().max(4000).optional()
});

const settingsPatchSchema = z.object({
  performanceProfile: z.enum(["high-quality", "balanced", "performance"]).optional(),
  wallpaperStyle: z.enum(["obsidian", "silk", "graphite"]).optional(),
  accentTone: z.enum(["ivory", "frost", "sage", "rose"]).optional(),
  surfaceStyle: z.enum(["smoked", "clear", "solid"]).optional(),
  ambientIntensity: z.number().min(0).max(1).optional(),
  cursorStyle: z.enum(["system", "refined"]).optional(),
  reduceMotion: z.boolean().optional(),
  reduceTransparency: z.boolean().optional(),
  glassIntensity: z.number().min(0).max(1).optional(),
  surfaceOpacity: z.number().min(0.25).max(1).optional(),
  desktopDimming: z.number().min(0).max(0.75).optional(),
  cornerRadiusScale: z.number().min(0.7).max(1.4).optional(),
  iconSize: z.number().min(58).max(104).optional(),
  textScale: z.number().min(0.88).max(1.2).optional(),
  desktopLayoutPreset: z.enum(["focused", "standard", "dense"]).optional(),
  desktopAlignment: z.enum(["left", "right"]).optional(),
  gridDensity: z.enum(["comfortable", "standard", "tight"]).optional(),
  gridGuideMode: z.enum(["edit", "always", "off"]).optional(),
  alignToGrid: z.boolean().optional(),
  showDesktopShortcuts: z.boolean().optional(),
  showWidgets: z.boolean().optional(),
  desktopWidgets: z.array(z.enum(["workspace", "windows", "recent", "local-controls", "calendar", "focus", "storage", "clock", "performance", "battery", "network", "audio", "uptime", "quick-launch", "notifications", "atlas-status"])).max(16).optional(),
  desktopGeometry: z.enum(["soft", "sharp", "technical"]).optional(),
  widgetStyle: z.enum(["glass", "solid", "outline"]).optional(),
  widgetDensity: z.enum(["stack", "mosaic"]).optional(),
  dockAlignment: z.enum(["left", "center", "right"]).optional(),
  dockSize: z.enum(["compact", "expanded"]).optional(),
  dockStyle: z.enum(["floating", "edge"]).optional(),
  dockMagnification: z.number().min(0).max(1).optional(),
  dockAutoHide: z.boolean().optional(),
  showDockLabels: z.boolean().optional(),
  motionIntensity: z.number().min(0).max(1).optional(),
  ambientAnimation: z.boolean().optional(),
  cursorLighting: z.boolean().optional(),
  startWithWindows: z.boolean().optional(),
  hideWindowsTaskbar: z.boolean().optional(),
  selectedDisplayId: z.string().nullable().optional(),
  atlasAutoConnect: z.boolean().optional(),
  atlasEndpoint: z.string().trim().max(240).optional(),
  diagnosticsOverlay: z.boolean().optional()
}).strict();

const compactError = (error: unknown): string => error instanceof Error ? error.message : String(error);
const displayInfo = () => {
  const primaryId = String(screen.getPrimaryDisplay().id);
  return screen.getAllDisplays().map((display, index) => ({
    id: String(display.id), label: display.label || `Display ${index + 1}`,
    bounds: { x: display.bounds.x, y: display.bounds.y, width: display.bounds.width, height: display.bounds.height },
    scaleFactor: display.scaleFactor, primary: String(display.id) === primaryId
  }));
};

const browserWindowHandle = (window: BrowserWindow): string | null => {
  try {
    const bytes = window.getNativeWindowHandle();
    const value = bytes.length >= 8 ? bytes.readBigUInt64LE(0) : BigInt(bytes.readUInt32LE(0));
    return `0x${value.toString(16).toUpperCase()}`;
  } catch {
    return null;
  }
};

const shellIconDataUrl = (): string | null => {
  const image = nativeImage.createFromPath(shellIconPath);
  return image.isEmpty() ? null : image.toDataURL();
};

const shellApplicationSnapshot = (): ShellSystemApplication => ({
  applicationId: "atlas-shell",
  identityKey: "atlas-shell",
  displayName: "ATLAS Shell",
  applicationType: "shell-system",
  executablePath: app.isPackaged ? app.getPath("exe") : process.execPath,
  runtimeState: app.isPackaged ? "packaged" : "development",
  processId: process.pid,
  nativeWindowHandles: [mainWindow, fileManagerWindow]
    .filter((window): window is BrowserWindow => Boolean(window && !window.isDestroyed()))
    .map(browserWindowHandle)
    .filter((handle): handle is string => Boolean(handle)),
  iconDataUrl: shellIconDataUrl()
});

const snapshot = (): ShellSnapshot => ({
  state: process.env.ATLAS_SHELL_CAPTURE_PANEL
    ? { ...storage.getState(), dock: { ...storage.getState().dock, activePanel: process.env.ATLAS_SHELL_CAPTURE_PANEL === "none" ? null : process.env.ATLAS_SHELL_CAPTURE_PANEL as DockPanelId } }
    : storage.getState(),
  displays: displayInfo(),
  platform: process.platform,
  appVersion: app.getVersion(),
  storagePath: storage.path,
  developmentMode,
  emergencyShortcut,
  taskbarControlAvailable: taskbarService.canControlTaskbar,
  applications,
  windows,
  shellApplication: shellApplicationSnapshot(),
  nativeHost: nativeHost.status,
  systemControls,
  taskbar: taskbarService.state,
  update: updateStatus,
  publisher: publisherService.status
});

const sendEvent = (event: ShellEvent) => {
  for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send("shell:event", event);
};

const maybeCaptureWindow = (window: BrowserWindow, kind: "shell" | "file-manager") => {
  const capturePath = process.env.ATLAS_SHELL_CAPTURE;
  const captureTarget = process.env.ATLAS_SHELL_CAPTURE_TARGET ?? "shell";
  if (!capturePath || captureTarget !== kind) return;
  setTimeout(async () => {
    try {
      const image = await window.webContents.capturePage();
      await writeFile(capturePath, image.toPNG());
      console.info("[atlas-shell capture]", capturePath);
    } finally {
      if (process.env.ATLAS_SHELL_CAPTURE_EXIT === "1") {
        await taskbarService.restoreTaskbar();
        isQuitting = true;
        app.quit();
      }
    }
  }, kind === "file-manager" ? 1800 : process.env.ATLAS_SHELL_CAPTURE_PANEL === "background" ? 6000 : 1200);
};
const broadcastState = () => sendEvent({ type: "runtime", snapshot: snapshot() });
const saveAndBroadcast = async (nextState: ShellState) => { const saved = await storage.save(nextState); broadcastState(); return saved; };

const applyAutostartPreference = (settings: ShellSettings) => {
  if (process.platform !== "win32" || !app.isPackaged) return;
  const portableExecutable = process.env.PORTABLE_EXECUTABLE_FILE;
  const executablePath = portableExecutable && path.isAbsolute(portableExecutable)
    ? portableExecutable
    : app.getPath("exe");
  app.setLoginItemSettings({
    openAtLogin: settings.startWithWindows,
    path: executablePath,
    args: portableExecutable ? [] : ["--startup"]
  });
};

const resizeDesktopWindow = () => {
  if (!mainWindow || mainWindow.isDestroyed() || developmentMode) return;
  const selected = screen.getAllDisplays().find(display => String(display.id) === storage.getState().settings.selectedDisplayId) ?? screen.getPrimaryDisplay();
  mainWindow.setBounds(selected.bounds, false);
};
const revealWindow = () => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (developmentMode) { mainWindow.show(); mainWindow.focus(); }
  else { resizeDesktopWindow(); mainWindow.showInactive(); }
};

const hideAllAtlasWindows = (): boolean => {
  let hidden = false;
  for (const window of BrowserWindow.getAllWindows()) {
    if (window.isDestroyed()) continue;
    window.hide();
    hidden = true;
  }
  return hidden;
};

const appendRecoveryEntry = async (entry: ShellRecoveryEntry): Promise<void> => {
  await recoveryService.write(entry);
  if (storageReady) {
    await storage.update(state => ({ ...state, recoveryLog: [entry, ...state.recoveryLog].slice(0, 30) }));
  }
  sendEvent({ type: "recovery", entry });
};

const emergencyRecovery = async (reason: string): Promise<ShellRecoveryEntry> => {
  console.warn("[atlas-shell recovery]", reason);
  lastRecoveryTrigger = reason;
  const taskbarRestored = await taskbarService.restoreTaskbar();
  taskbarService.disableCustomTaskbarMode();
  taskbarRestorationResult = taskbarRestored ? "success" : "failed";
  const windowHidden = Boolean(mainWindow && !mainWindow.isDestroyed());
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
  const result = taskbarRestored ? "completed" : "taskbar restoration was not confirmed";
  lastRecoveryResult = result;
  const entry = { time: Date.now(), reason, taskbarRestoreAttempted: true, windowHidden, taskbarRestored, result };
  await recoveryService.write(entry);
  if (storageReady) await storage.update(state => ({ ...state, settings: { ...state.settings, hideWindowsTaskbar: false }, recoveryLog: [entry, ...state.recoveryLog].slice(0, 30) }));
  sendEvent({ type: "recovery", entry });
  return entry;
};

const emergencyExit = (trigger: string): Promise<void> => {
  if (emergencyExitPromise) return emergencyExitPromise;
  emergencyExitPromise = (async () => {
    console.warn("[atlas-shell emergency exit]", trigger);
    lastRecoveryTrigger = trigger;
    lastRecoveryResult = "in progress";
    taskbarRestorationResult = "pending";
    sendEvent({ type: "recovery-status", message: "Returning to Windows…" });

    let recoveryFlagArmed = true;
    try {
      await taskbarService.markEmergencyRecoveryActive(trigger);
    } catch (error) {
      recoveryFlagArmed = false;
      console.error("[atlas-shell emergency exit] could not arm recovery flag", error);
    }

    let taskbarRestored = false;
    try {
      taskbarRestored = await taskbarService.restoreTaskbar();
    } catch (error) {
      console.error("[atlas-shell emergency exit] taskbar restoration failed", error);
    }
    taskbarService.disableCustomTaskbarMode();
    taskbarRestorationResult = taskbarRestored ? "success" : "failed";

    if (storageReady) {
      try {
        await storage.update(state => ({ ...state, settings: { ...state.settings, hideWindowsTaskbar: false } }));
      } catch (error) {
        console.error("[atlas-shell emergency exit] could not disable the persisted custom taskbar setting", error);
      }
    }

    const windowHidden = hideAllAtlasWindows();
    try {
      if (nativeHost.connected) await nativeHost.request("taskbar.showDesktop", {}, 1200);
    } catch (error) {
      console.warn("[atlas-shell emergency exit] Windows desktop could not be foregrounded", error);
    }

    const result = taskbarRestored
      ? (recoveryFlagArmed ? "completed" : "completed; recovery flag could not be armed")
      : "taskbar restoration was not confirmed; recovery flag retained";
    lastRecoveryResult = result;
    const entry: ShellRecoveryEntry = {
      time: Date.now(), reason: trigger, taskbarRestoreAttempted: true, windowHidden, taskbarRestored, result
    };
    try {
      await appendRecoveryEntry(entry);
    } catch (error) {
      console.error("[atlas-shell emergency exit] recovery log could not be written", error);
    }
    console.warn("[atlas-shell emergency exit result]", result, `taskbar=${taskbarRestorationResult}`);

    await nativeHost.stop();
    isQuitting = true;
    app.quit();
  })().catch(async (error) => {
    console.error("[atlas-shell emergency exit] unexpected failure", error);
    hideAllAtlasWindows();
    await nativeHost.stop().catch(() => undefined);
    isQuitting = true;
    app.quit();
  });
  return emergencyExitPromise;
};

const registerFastEmergencyShortcut = () => {
  try {
    const accepted = globalShortcut.register(fastEmergencyShortcut, () => {
      void emergencyExit("Alt+F1 emergency exit was used.");
    });
    altF1ShortcutRegistered = accepted && globalShortcut.isRegistered(fastEmergencyShortcut);
  } catch (error) {
    altF1ShortcutRegistered = false;
    console.error("[atlas-shell shortcut] Alt+F1 registration threw an error", error);
  }
  if (altF1ShortcutRegistered) {
    console.info("[atlas-shell shortcut] Alt+F1 emergency exit registered.");
  } else {
    const message = "[atlas-shell shortcut] Alt+F1 could not be registered; another application may have reserved it. Ctrl+Alt+Shift+F12 remains available.";
    console.error(message);
    void recoveryService.writeMessage(message).catch(error => console.error("[atlas-shell shortcut] conflict log could not be written", error));
    try {
      const accepted = globalShortcut.register(fallbackEmergencyShortcut, () => {
        void emergencyExit(`${fallbackEmergencyShortcut} emergency exit was used.`);
      });
      fallbackEmergencyShortcutRegistered = accepted && globalShortcut.isRegistered(fallbackEmergencyShortcut);
    } catch (error) {
      fallbackEmergencyShortcutRegistered = false;
      console.error(`[atlas-shell shortcut] ${fallbackEmergencyShortcut} registration threw an error`, error);
    }
    if (fallbackEmergencyShortcutRegistered) {
      console.info(`[atlas-shell shortcut] fallback emergency exit registered: ${fallbackEmergencyShortcut}`);
    } else {
      console.error(`[atlas-shell shortcut] fallback emergency exit unavailable: ${fallbackEmergencyShortcut}`);
    }
  }
};

const configureWindowSecurity = (window: BrowserWindow) => {
  window.setMenuBarVisibility(false);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", event => event.preventDefault());
  window.webContents.on("will-attach-webview", event => event.preventDefault());
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  window.webContents.on("render-process-gone", (_event, details) => void emergencyRecovery(`renderer_process_gone:${details.reason}`));
};

const createMainWindow = async () => {
  const display = screen.getPrimaryDisplay();
  const windowBounds = developmentMode ? { width: 1280, height: 820 } : display.bounds;
  mainWindow = new BrowserWindow({
    ...windowBounds, minWidth: developmentMode ? 980 : undefined, minHeight: developmentMode ? 660 : undefined,
    show: false, frame: developmentMode, transparent: true, backgroundColor: "#00000000", title: "ATLAS Shell",
    icon: shellIconPath,
    hasShadow: developmentMode, resizable: developmentMode, movable: developmentMode, skipTaskbar: desktopMode,
    fullscreenable: desktopMode,
    webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: developmentMode }
  });
  configureWindowSecurity(mainWindow);
  mainWindow.on("unresponsive", () => void emergencyRecovery("window_unresponsive"));
  mainWindow.on("close", event => { if (desktopMode && !isQuitting) { event.preventDefault(); mainWindow?.hide(); } });
  if (process.env.ELECTRON_RENDERER_URL) await mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  else await mainWindow.loadFile(rendererPath);
};

const openFileManager = async () => {
  if (fileManagerWindow && !fileManagerWindow.isDestroyed()) { fileManagerWindow.show(); fileManagerWindow.focus(); return; }
  fileManagerWindow = new BrowserWindow({
    width: 1180, height: 760, minWidth: 860, minHeight: 560, show: false, title: "ATLAS Files",
    backgroundColor: "#090a0b", autoHideMenuBar: true, icon: shellIconPath,
    webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false, sandbox: true, devTools: developmentMode }
  });
  configureWindowSecurity(fileManagerWindow);
  fileManagerWindow.on("closed", () => { fileManagerWindow = null; });
  if (process.env.ELECTRON_RENDERER_URL) await fileManagerWindow.loadURL(`${process.env.ELECTRON_RENDERER_URL}?window=file-manager`);
  else await fileManagerWindow.loadFile(rendererPath, { query: { window: "file-manager" } });
  fileManagerWindow.show();
};

const openWindowsFileExplorer = async (): Promise<void> => {
  await nativeHost.request("system.openTool", { tool: "fileExplorer" });
};

const createTray = () => {
  const loadedIcon = nativeImage.createFromPath(shellIconPath);
  const icon = loadedIcon.isEmpty() ? nativeImage.createEmpty() : loadedIcon.resize({ width: 24, height: 24, quality: "best" });
  tray = new Tray(icon);
  tray.setToolTip("ATLAS Shell");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Show ATLAS Shell", click: revealWindow },
    { label: "Open Windows File Explorer", click: () => void openWindowsFileExplorer() },
    { label: "Open ATLAS Files (advanced)", click: () => void openFileManager() },
    { label: "Show Windows tray temporarily", click: () => void showWindowsTrayTemporarily() },
    { label: "Return to ATLAS taskbar", click: () => void returnToAtlasTaskbar() },
    { label: "Emergency Recovery", click: () => void emergencyRecovery("tray_emergency_recovery") },
    { label: "Emergency Exit — Alt+F1", click: () => void emergencyExit("Tray Emergency Exit — Alt+F1 was used.") },
    { type: "separator" },
    { label: "Exit Shell and Restore Windows", click: () => void emergencyExit("Tray Exit Shell and Restore Windows was used.") }
  ]));
};

const refreshNativeRuntime = async (discoverApplications: boolean) => {
  if (!nativeHost.connected || nativeRefreshInFlight) return;
  nativeRefreshInFlight = true;
  try {
    if (discoverApplications) {
      applicationIndexStatus = "loading";
      applications = await nativeHost.request<DiscoveredApplication[]>("apps.discover", {}, 90000);
      applicationIndexStatus = "ready";
    }
    windows = await nativeHost.request<TrackedWindow[]>("windows.list");
    try { systemControls = await nativeHost.request<SystemControlSnapshot>("system.snapshot"); } catch { systemControls = null; }
    try { iconDiagnostics = await nativeHost.request<IconCacheDiagnostics>("icons.status"); } catch { }
    try {
      const identityDiagnostics = await nativeHost.request<{ unresolvedIdentities: string[] }>("identity.diagnostics");
      unresolvedApplicationIdentities = identityDiagnostics.unresolvedIdentities;
    } catch { }
    if (storageReady && discoverApplications) {
      const state = storage.getState();
      await storage.save({ ...state, shortcuts: refreshShortcutBindings(state.shortcuts, applications, shellRoot) });
    }
    broadcastState();
  } catch (error) {
    applicationIndexStatus = "error";
    console.error("[atlas-shell native refresh]", error);
  } finally {
    nativeRefreshInFlight = false;
  }
};

const refreshSystemStatus = async () => {
  if (!nativeHost.connected || systemRefreshInFlight || nativeRefreshInFlight) return;
  systemRefreshInFlight = true;
  try {
    systemControls = await nativeHost.request<SystemControlSnapshot>("system.snapshot", {}, 5000);
    broadcastState();
  } catch (error) {
    console.warn("[atlas-shell system refresh]", compactError(error));
  } finally {
    systemRefreshInFlight = false;
  }
};

const initializeStorage = async (disableTaskbarAfterRecovery: boolean) => {
  const loaded = await storage.load();
  const latestRecovery = loaded.recoveryLog[0];
  if (latestRecovery) {
    lastRecoveryTrigger = latestRecovery.reason;
    lastRecoveryResult = latestRecovery.result ?? "completed";
    const priorTaskbarRestored = latestRecovery.taskbarRestored ?? latestRecovery.taskbarRestoreAttempted;
    taskbarRestorationResult = priorTaskbarRestored ? "success" : "failed";
  }
  let shortcuts = refreshShortcutBindings(loaded.shortcuts, applications, shellRoot);
  for (const shortcut of shortcuts) {
    const legacyManualPath = shortcut.statusLabel === "User selected" ? shortcut.executablePath : undefined;
    const manualPath = shortcut.targetBinding?.type === "manualExecutable" ? shortcut.targetBinding.resolvedPath : legacyManualPath;
    if (!manualPath || !nativeHost.connected) continue;
    try {
      const appRecord = await nativeHost.request<DiscoveredApplication>("apps.registerManual", { displayName: shortcut.name, executablePath: manualPath });
      applications = [...applications.filter(app => app.id !== appRecord.id), appRecord];
      shortcuts = shortcuts.map(item => item.id === shortcut.id ? bindShortcutToApplication(item, appRecord) : item);
    } catch { }
  }
  await storage.save({
    ...loaded,
    settings: disableTaskbarAfterRecovery ? { ...loaded.settings, hideWindowsTaskbar: false } : loaded.settings,
    shortcuts
  });
  storageReady = true;
  applyAutostartPreference(storage.getState().settings);
};

const performShortcutLaunch = async (shortcutId: string): Promise<LaunchResult> => {
  const state = storage.getState();
  const shortcut = state.shortcuts.find(item => item.id === shortcutId);
  if (!shortcut) return { ok: false, shortcutId, message: "Shortcut was not found." };
  let shouldOpenSettings = false;
  const result = await launchBoundShortcut(shortcut, applications, nativeHost, () => { shouldOpenSettings = true; }, openWindowsFileExplorer, shellRoot);
  const nextRecent = result.ok ? [shortcutId, ...state.recentShortcutIds.filter(id => id !== shortcutId)].slice(0, 12) : state.recentShortcutIds;
  await saveAndBroadcast({
    ...state,
    shortcuts: state.shortcuts.map(item => item.id === shortcutId ? { ...item, lastLaunchError: result.ok ? undefined : result.message } : item),
    dock: { ...state.dock, activePanel: shouldOpenSettings ? "settings" : state.dock.activePanel },
    recentShortcutIds: nextRecent
  });
  sendEvent({ type: "launch-result", result });
  return result;
};

const performFileOperation = async (operation: FileOperation): Promise<NativeActionResult> => {
  switch (operation.type) {
    case "createFolder": return nativeHost.request("files.createFolder", operation);
    case "rename": return nativeHost.request("files.rename", operation);
    case "copy": return nativeHost.request("files.copy", operation, 10 * 60 * 1000);
    case "move": return nativeHost.request("files.move", operation, 10 * 60 * 1000);
    case "duplicate": return nativeHost.request("files.duplicate", operation, 10 * 60 * 1000);
    case "properties": return nativeHost.request("files.properties", operation);
    case "open": return nativeHost.request("files.open", operation);
    case "openInExplorer": return nativeHost.request("files.openInExplorer", operation);
    case "delete": return nativeHost.request("files.delete", operation, 10 * 60 * 1000);
  }
};

const showShellDesktop = async (): Promise<NativeActionResult> => {
  if (storageReady) await storage.update(state => ({ ...state, dock: { ...state.dock, activePanel: null } }));
  revealWindow();
  broadcastState();
  return { ok: true, message: "ATLAS Shell desktop is ready." };
};

const returnToWindows = async (): Promise<NativeActionResult> => {
  const restored = await taskbarService.restoreTaskbar();
  taskbarRestorationResult = restored ? "success" : "failed";
  hideAllAtlasWindows();
  try { if (nativeHost.connected) await nativeHost.request("taskbar.showDesktop", {}, 1200); } catch { }
  broadcastState();
  return {
    ok: restored || developmentMode,
    message: restored || developmentMode
      ? "Shell hidden. Windows desktop is available."
      : "Shell hidden, but Windows taskbar restoration was not confirmed. Use Alt+F1 recovery."
  };
};

const restartShellUi = async (): Promise<NativeActionResult> => {
  if (storageReady) await storage.update(state => ({ ...state, dock: { ...state.dock, activePanel: null } }));
  const windowsToReload = BrowserWindow.getAllWindows().filter(window => !window.isDestroyed());
  setTimeout(() => windowsToReload.forEach(window => !window.isDestroyed() && window.webContents.reload()), 80);
  return { ok: true, message: "Restarting the ATLAS Shell interface." };
};

const showWindowsTrayTemporarily = async (): Promise<NativeActionResult> => {
  const restored = await taskbarService.showWindowsTrayTemporarily();
  taskbarRestorationResult = restored ? "success" : "failed";
  broadcastState();
  return {
    ok: restored,
    message: restored
      ? "Windows taskbar is visible. Use Return to ATLAS taskbar when finished."
      : "Windows taskbar restoration was not confirmed."
  };
};

const returnToAtlasTaskbar = async (): Promise<NativeActionResult> => {
  const message = await taskbarService.returnToAtlasTaskbar(storage.getState().settings, shellReady);
  broadcastState();
  return { ok: taskbarService.state.hidden, message };
};

const loadBackgroundApplications = async (): Promise<BackgroundApplicationsSnapshot> => {
  const nativeSnapshot = await nativeHost.request<BackgroundApplicationsSnapshot>("background.list", {}, 20000);
  const shellApplication = shellApplicationSnapshot();
  const state = storage.getState();
  const shellRecord: BackgroundApplication = {
    id: "atlas-shell",
    identityKey: "atlas-shell",
    displayName: "ATLAS Shell",
    categories: state.settings.startWithWindows ? ["shell-service", "startup"] : ["shell-service"],
    iconDataUrl: shellApplication.iconDataUrl,
    processCount: 1,
    backgroundStatus: "shell-service",
    trayStatus: "not-detected",
    startupStatus: state.settings.startWithWindows ? "enabled" : "not-configured",
    executablePath: shellApplication.executablePath,
    publisher: "ATLAS",
    canOpen: true,
    canClose: false,
    canTerminate: false,
    canOpenLocation: true,
    canOpenProperties: true,
    canDisableStartup: state.settings.startWithWindows,
    protected: true
  };
  return { ...nativeSnapshot, applications: [shellRecord, ...nativeSnapshot.applications.filter(item => item.identityKey !== "atlas-shell")] };
};

const performBackgroundAction = async (applicationId: string, action: BackgroundApplicationAction): Promise<NativeActionResult> => {
  if (applicationId === "atlas-shell") {
    if (action === "open") return showShellDesktop();
    if (action === "openLocation") return nativeHost.request("files.openInExplorer", { path: shellApplicationSnapshot().executablePath });
    if (action === "properties") return nativeHost.request("files.properties", { path: shellApplicationSnapshot().executablePath });
    if (action === "disableStartup") {
      const state = storage.getState();
      const settings = { ...state.settings, startWithWindows: false };
      applyAutostartPreference(settings);
      await saveAndBroadcast({ ...state, settings });
      return { ok: true, message: "ATLAS Shell startup disabled." };
    }
    throw new Error("ATLAS Shell can only be exited through the safe Shell exit control.");
  }
  if (action === "disableStartup") throw new Error("Only Shell-managed startup entries can be disabled here.");
  return nativeHost.request<NativeActionResult>("background.action", { applicationId, action }, 20000);
};

const rebuildIconCache = async (mode: "missing" | "all"): Promise<NativeActionResult> => {
  const result = await nativeHost.request<{
    message: string;
    applications: DiscoveredApplication[];
    status: IconCacheDiagnostics;
  }>("icons.rebuild", { mode }, 120000);
  applications = result.applications;
  iconDiagnostics = result.status;
  windows = await nativeHost.request<TrackedWindow[]>("windows.refresh", {}, 20000);
  if (storageReady) {
    const state = storage.getState();
    await storage.save({ ...state, shortcuts: refreshShortcutBindings(state.shortcuts, applications, shellRoot) });
  }
  broadcastState();
  return { ok: true, message: result.message };
};

const performShellAction = async (action: z.infer<typeof shellActionSchema>["action"]): Promise<NativeActionResult> => {
  if (action === "showDesktop") return showShellDesktop();
  if (action === "openSettings" || action === "openDiagnostics") {
    const panel: DockPanelId = action === "openDiagnostics" ? "diagnostics" : "settings";
    await storage.update(state => ({ ...state, dock: { ...state.dock, activePanel: panel } }));
    revealWindow();
    broadcastState();
    return { ok: true, message: action === "openDiagnostics" ? "Opening Diagnostics." : "Opening Shell Settings." };
  }
  if (action === "restartUi") return restartShellUi();
  if (action === "returnToWindows") return returnToWindows();
  if (action === "showWindowsTray") return showWindowsTrayTemporarily();
  if (action === "returnToAtlasTaskbar") return returnToAtlasTaskbar();
  void emergencyExit("Shell Exit ATLAS Shell control was used.");
  return { ok: true, message: "Exiting ATLAS Shell and restoring Windows." };
};

const registerIpc = () => {
  ipcMain.handle("shell:renderer-ready", async (event, kind: unknown) => {
    if (!storageReady) throw new Error("Shell storage is still loading.");
    const windowKind = kind === "file-manager" ? "file-manager" : "shell";
    if (windowKind === "shell") {
      revealWindow();
      shellReady = true;
      if (storage.getState().settings.hideWindowsTaskbar) {
        setTimeout(() => void taskbarService.applyPreference(storage.getState().settings, true).then(broadcastState).catch(error => {
          sendEvent({ type: "launch-result", result: { ok: false, message: compactError(error), action: "retry" } });
        }), 300);
      }
    }
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    if (senderWindow) maybeCaptureWindow(senderWindow, windowKind);
    return snapshot();
  });
  ipcMain.handle("shell:get-snapshot", () => snapshot());
  ipcMain.handle("shell:update-settings", async (_event, patch: unknown) => {
    const parsed = settingsPatchSchema.parse(patch);
    const previous = storage.getState();
    const nextSettings = { ...previous.settings, ...parsed };
    applyAutostartPreference(nextSettings);
    if (parsed.hideWindowsTaskbar !== undefined) await taskbarService.applyPreference(nextSettings, shellReady);
    const saved = await saveAndBroadcast({ ...previous, settings: nextSettings });
    resizeDesktopWindow();
    return saved.settings;
  });
  ipcMain.handle("shell:set-active-panel", async (_event, payload: unknown) => {
    const parsed = dockPanelSchema.parse(payload);
    const next = await storage.update(state => ({ ...state, dock: { ...state.dock, activePanel: parsed.panel as DockPanelId } }));
    broadcastState(); return next.dock;
  });
  ipcMain.handle("shell:update-shortcut-position", async (_event, payload: unknown) => {
    const parsed = positionSchema.parse(payload);
    const next = await storage.update(state => ({ ...state, shortcuts: state.shortcuts.map(item => item.id === parsed.shortcutId ? { ...item, position: parsed.position } : item) }));
    broadcastState(); return next.shortcuts.find(item => item.id === parsed.shortcutId);
  });
  ipcMain.handle("shell:update-folder-position", async (_event, payload: unknown) => {
    const parsed = folderPositionSchema.parse(payload);
    const next = await storage.update(state => ({ ...state, folders: state.folders.map(item => item.id === parsed.folderId ? { ...item, position: parsed.position } : item) }));
    broadcastState(); return next.folders.find(item => item.id === parsed.folderId);
  });
  ipcMain.handle("shell:launch-shortcut", (_event, payload: unknown) => performShortcutLaunch(shortcutIdSchema.parse(payload).shortcutId));
  ipcMain.handle("shell:launch-application", async (_event, payload: unknown) => {
    const { applicationId } = applicationIdSchema.parse(payload);
    const application = applications.find(item => item.id === applicationId);
    if (!application) throw new Error("Application is no longer in the detected index.");
    const result = await nativeHost.request<NativeActionResult>("apps.launch", { applicationId });
    sendEvent({ type: "launch-result", result: { ok: true, applicationId, message: result.message } });
    return result;
  });
  ipcMain.handle("shell:get-shortcut-candidates", (_event, payload: unknown) => {
    const { shortcutId } = shortcutIdSchema.parse(payload);
    const shortcut = storage.getState().shortcuts.find(item => item.id === shortcutId);
    if (!shortcut) throw new Error("Shortcut was not found.");
    return { shortcut, candidates: candidatesForShortcut(shortcut, applications) };
  });
  ipcMain.handle("shell:bind-shortcut-target", async (_event, payload: unknown) => {
    const parsed = bindTargetSchema.parse(payload);
    const application = applications.find(item => item.id === parsed.applicationId);
    if (!application) throw new Error("The selected application is no longer available.");
    const next = await storage.update(state => ({ ...state, shortcuts: state.shortcuts.map(item => item.id === parsed.shortcutId ? bindShortcutToApplication(item, application) : item) }));
    broadcastState();
    if (parsed.launch) return performShortcutLaunch(parsed.shortcutId);
    return next.shortcuts.find(item => item.id === parsed.shortcutId);
  });
  ipcMain.handle("shell:locate-executable", async (_event, payload: unknown) => {
    const { shortcutId } = shortcutIdSchema.parse(payload);
    const state = storage.getState();
    const shortcut = state.shortcuts.find(item => item.id === shortcutId);
    if (!shortcut) return { ok: false, message: "Shortcut was not found." };
    const options: OpenDialogOptions = { title: `Locate ${shortcut.name}`, properties: ["openFile"], filters: [{ name: "Windows executable", extensions: ["exe"] }] };
    const result = mainWindow && !mainWindow.isDestroyed() ? await dialog.showOpenDialog(mainWindow, options) : await dialog.showOpenDialog(options);
    if (result.canceled || result.filePaths.length === 0) return { ok: false, message: "Executable selection cancelled." };
    const application = await nativeHost.request<DiscoveredApplication>("apps.registerManual", { displayName: shortcut.name, executablePath: result.filePaths[0] });
    applications = [...applications.filter(item => item.id !== application.id), application];
    const next = await storage.update(current => ({ ...current, shortcuts: current.shortcuts.map(item => item.id === shortcutId ? {
      ...bindShortcutToApplication(item, application),
      targetBinding: { type: "manualExecutable", applicationId: application.id, resolvedPath: application.executablePath ?? undefined, source: "manual", displayName: application.displayName }
    } : item) }));
    broadcastState();
    return { ok: true, shortcut: next.shortcuts.find(item => item.id === shortcutId), message: `${shortcut.name} target saved.` };
  });
  ipcMain.handle("shell:window-action", async (_event, payload: unknown) => {
    const parsed = windowActionSchema.parse(payload);
    const result = await nativeHost.request<NativeActionResult>("windows.action", parsed);
    setTimeout(() => void refreshNativeRuntime(false), 180);
    return result;
  });
  ipcMain.handle("shell:create-folder", async (_event, payload: unknown) => {
    const parsed = folderSchema.parse(payload ?? {}); const state = storage.getState(); const folderId = `folder-${Date.now()}`;
    const position: DesktopPosition = parsed.position ?? { column: state.settings.desktopAlignment === "left" ? 3 : 0, row: Math.max(0, state.folders.length) };
    const folder = { id: folderId, name: parsed.name, shortcutIds: Array.from(new Set(parsed.shortcutIds)), applicationIdentityKeys: Array.from(new Set(parsed.applicationIdentityKeys)), position };
    await saveAndBroadcast({ ...state, folders: [folder, ...state.folders] }); return folder;
  });
  ipcMain.handle("shell:update-folder", async (_event, payload: unknown) => {
    const parsed = updateFolderSchema.parse(payload);
    const next = await storage.update(state => ({
      ...state,
      folders: state.folders.map(folder => folder.id === parsed.folderId
        ? { ...folder, name: parsed.name, shortcutIds: Array.from(new Set(parsed.shortcutIds)), applicationIdentityKeys: Array.from(new Set(parsed.applicationIdentityKeys)) }
        : folder)
    }));
    broadcastState();
    return next.folders.find(folder => folder.id === parsed.folderId);
  });
  ipcMain.handle("shell:delete-folder", async (_event, payload: unknown) => {
    const { folderId } = folderIdSchema.parse(payload);
    const next = await storage.update(state => ({ ...state, folders: state.folders.filter(folder => folder.id !== folderId) }));
    broadcastState();
    return { ok: true, message: "Folder deleted.", folderCount: next.folders.length };
  });
  ipcMain.handle("shell:rename-shortcut", async (_event, payload: unknown) => {
    const parsed = renameShortcutSchema.parse(payload); const next = await storage.update(state => ({ ...state, shortcuts: state.shortcuts.map(item => item.id === parsed.shortcutId ? { ...item, name: parsed.name } : item) })); broadcastState(); return next.shortcuts.find(item => item.id === parsed.shortcutId);
  });
  ipcMain.handle("shell:set-shortcut-hidden", async (_event, payload: unknown) => {
    const parsed = booleanShortcutSchema.parse(payload); const next = await storage.update(state => ({ ...state, shortcuts: state.shortcuts.map(item => item.id === parsed.shortcutId ? { ...item, hidden: parsed.value } : item) })); broadcastState(); return next.shortcuts.find(item => item.id === parsed.shortcutId);
  });
  ipcMain.handle("shell:set-shortcut-pinned", async (_event, payload: unknown) => {
    const parsed = booleanShortcutSchema.parse(payload); const next = await storage.update(state => {
      const pinnedShortcutIds = parsed.value ? Array.from(new Set([...state.dock.pinnedShortcutIds, parsed.shortcutId])) : state.dock.pinnedShortcutIds.filter(id => id !== parsed.shortcutId);
      return { ...state, shortcuts: state.shortcuts.map(item => item.id === parsed.shortcutId ? { ...item, pinnedToDock: parsed.value } : item), dock: { ...state.dock, pinnedShortcutIds } };
    }); broadcastState(); return next.dock;
  });
  ipcMain.handle("shell:reset-layout", async () => {
    const defaults = createDefaultShellState(atlasRepoRoot); const state = storage.getState();
    await saveAndBroadcast({ ...state, shortcuts: refreshShortcutBindings(defaults.shortcuts, applications, shellRoot), folders: defaults.folders, dock: defaults.dock, settings: { ...state.settings, desktopLayoutPreset: "standard", desktopAlignment: "left" } }); return snapshot();
  });
  ipcMain.handle("shell:open-file-manager", () => openFileManager());
  ipcMain.handle("shell:get-file-home", () => nativeHost.request<FileManagerHome>("files.home"));
  ipcMain.handle("shell:get-drives", () => nativeHost.request<FileManagerDrive[]>("files.drives"));
  ipcMain.handle("shell:list-directory", (_event, payload: unknown) => nativeHost.request<FileManagerEntry[]>("files.list", listFilesSchema.parse(payload), 30000));
  ipcMain.handle("shell:file-operation", (_event, payload: unknown) => performFileOperation(fileOperationSchema.parse(payload) as FileOperation));
  ipcMain.handle("shell:scan-cleanup", (_event, payload: unknown) => cleanupService.scan(cleanupModeSchema.parse(payload).mode as CleanupMode));
  ipcMain.handle("shell:run-cleanup", (_event, payload: unknown) => cleanupService.clean(cleanupModeSchema.parse(payload).mode as CleanupMode));
  ipcMain.handle("shell:connect-atlas", async (_event, payload: unknown) => {
    const { endpoint } = atlasConnectSchema.parse(payload);
    const atlas = await atlasCoreService.connect(endpoint);
    await storage.update(state => ({ ...state, atlas }));
    broadcastState();
    return atlas;
  });
  ipcMain.handle("shell:system-action", async (_event, payload: unknown) => {
    const action = systemActionSchema.parse(payload); let result: NativeActionResult;
    if (action.type === "setVolume") result = await nativeHost.request("system.setVolume", action);
    else if (action.type === "setMute") result = await nativeHost.request("system.setMute", action);
    else if (action.type === "setAudioDevice") result = await nativeHost.request("system.setAudioDevice", action);
    else if (action.type === "mediaControl") result = await nativeHost.request("system.mediaControl", action);
    else if (action.type === "openNotificationCenter") result = await nativeHost.request("system.openNotificationCenter", action);
    else if (action.type === "openSettings") result = await nativeHost.request("system.openSettings", action);
    else result = await nativeHost.request("system.openTool", action);
    try { systemControls = await nativeHost.request("system.snapshot"); } catch { }
    broadcastState(); return result;
  });
  ipcMain.handle("shell:power-action", (_event, payload: unknown) => nativeHost.request<NativeActionResult>("power.execute", powerSchema.parse(payload)));
  ipcMain.handle("shell:refresh-native", async () => { await refreshNativeRuntime(true); return snapshot(); });
  ipcMain.handle("shell:get-background-applications", () => loadBackgroundApplications());
  ipcMain.handle("shell:background-action", (_event, payload: unknown) => {
    const parsed = backgroundActionSchema.parse(payload);
    return performBackgroundAction(parsed.applicationId, parsed.action as BackgroundApplicationAction);
  });
  ipcMain.handle("shell:shell-action", (_event, payload: unknown) => performShellAction(shellActionSchema.parse(payload).action));
  ipcMain.handle("shell:rebuild-icons", (_event, payload: unknown) => rebuildIconCache(iconRebuildSchema.parse(payload).mode));
  ipcMain.handle("shell:open-icon-cache", () => nativeHost.request<NativeActionResult>("icons.openCache"));
  ipcMain.handle("shell:copy-icon-errors", () => {
    const text = iconDiagnostics.extractionErrors.length
      ? iconDiagnostics.extractionErrors.map(item => `${new Date(item.time).toISOString()} | ${item.identityKey} | ${item.source} | ${item.message}`).join("\n")
      : "No icon extraction errors recorded.";
    clipboard.writeText(text);
    return { ok: true, message: "Icon extraction errors copied." };
  });
  ipcMain.handle("shell:report-renderer-error", async (_event, payload: unknown) => {
    const parsed = rendererErrorSchema.parse(payload);
    await recoveryService.writeMessage(`[renderer:${parsed.scope}] ${parsed.message}${parsed.stack ? `\n${parsed.stack}` : ""}`);
    return { ok: true };
  });
  ipcMain.handle("shell:check-for-updates", () => checkForUpdates());
  ipcMain.handle("shell:install-update", () => {
    if (updateStatus.state !== "ready") return { ok: false, message: "No downloaded update is ready to install." };
    setImmediate(() => autoUpdater.quitAndInstall(false, true));
    return { ok: true, message: "Restarting to install the update." };
  });
  ipcMain.handle("shell:refresh-notifications", async () => {
    await refreshDeveloperNotifications();
    return storage.getState().notifications;
  });
  ipcMain.handle("shell:mark-notification-read", async (_event, payload: unknown) => {
    const { id } = notificationIdSchema.parse(payload);
    const next = await storage.update(state => ({
      ...state,
      notifications: state.notifications.map(item => item.id === id ? { ...item, read: true } : item)
    }));
    broadcastState();
    return next.notifications;
  });
  ipcMain.handle("shell:mark-all-notifications-read", async () => {
    const next = await storage.update(state => ({
      ...state,
      notifications: state.notifications.map(item => ({ ...item, read: true }))
    }));
    broadcastState();
    return next.notifications;
  });
  ipcMain.handle("shell:publisher-save-token", (_event, payload: unknown): Promise<PublisherStatus> => {
    const { token } = publisherTokenSchema.parse(payload);
    return publisherService.saveToken(token);
  });
  ipcMain.handle("shell:publisher-publish-notification", async (_event, payload: unknown) => {
    const notification = await publisherService.publishNotification(publisherNotificationSchema.parse(payload));
    await appendNotification(notification);
    return notification;
  });
  ipcMain.handle("shell:publisher-publish-release", (_event, payload: unknown) =>
    publisherService.publishRelease(publisherReleaseSchema.parse(payload)));
  ipcMain.handle("shell:return-to-windows", () => returnToWindows());
  ipcMain.handle("shell:trigger-recovery", (_event, reason: unknown) => emergencyRecovery(typeof reason === "string" ? reason : "renderer_requested_recovery"));
  ipcMain.handle("shell:exit-and-restore", () => { void emergencyExit("Renderer Exit Shell and Restore Windows was used."); return { ok: true, message: "Exiting Shell and restoring Windows." }; });
  ipcMain.handle("shell:get-diagnostics", (): ShellDiagnosticInfo => {
    const state = storage.getState(); return {
      appVersion: app.getVersion(), storagePath: storage.path, platform: process.platform, atlasState: state.atlas.state,
      performanceProfile: state.settings.performanceProfile, hideWindowsTaskbar: state.settings.hideWindowsTaskbar,
      lastStableLayoutSavedAt: state.lastStableLayoutSavedAt, recoveryCount: state.recoveryLog.length,
      nativeHostConnection: nativeHost.status.connection, nativeHostVersion: nativeHost.status.version,
      applicationIndexStatus, detectedApplicationCount: applications.length, trackedWindowCount: windows.length,
      customTaskbarState: taskbarService.state.hidden ? "active" : "inactive",
      windowsTaskbarState: taskbarService.state.windowsTaskbarVisible ? "visible" : "hidden",
      recoveryState: taskbarService.state.recoveryArmed ? "armed" : "clean",
      globalShortcutStatus: {
        ...nativeHost.status.globalShortcuts,
        altF1: altF1ShortcutRegistered,
        fallbackEmergency: fallbackEmergencyShortcutRegistered
      },
      altF1ShortcutRegistered,
      fallbackEmergencyShortcut,
      fallbackEmergencyShortcutRegistered,
      existingRecoveryShortcutRegistered: nativeHost.status.globalShortcuts.emergency === true,
      lastRecoveryTrigger, lastRecoveryResult, taskbarRestorationResult,
      lastNativeError: nativeHost.status.lastError,
      logsPath: recoveryService.path,
      iconCachePath: iconDiagnostics.cachePath,
      cachedIconVariantCount: iconDiagnostics.cachedVariantCount,
      iconExtractionErrorCount: iconDiagnostics.extractionErrorCount,
      iconExtractionErrors: iconDiagnostics.extractionErrors,
      unresolvedApplicationIdentities,
      updateStatus: updateStatus.state,
      updateChannelConfigured: app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE
    };
  });
};

nativeHost.on("status", () => broadcastState());
publisherService.on("status", (status: PublisherStatus) => {
  sendEvent({ type: "publisher-status", status });
  if (storageReady) broadcastState();
});
nativeHost.on("event", (eventName: string, payload: unknown) => {
  if (eventName === "windows.changed") { windows = payload as TrackedWindow[]; broadcastState(); }
  if (eventName === "host.ready") void refreshNativeRuntime(applications.length === 0);
  if (eventName === "files.progress") {
    const progress = payload as { state?: "running" | "completed" | "failed"; message?: string; command?: string };
    if (progress.state && progress.message && progress.command) {
      sendEvent({ type: "file-progress", state: progress.state, message: progress.message, command: progress.command });
    }
  }
  if (eventName === "globalShortcut") {
    const action = (payload as { action?: string })?.action;
    if (action === "emergency") { void emergencyRecovery("native_global_shortcut"); return; }
    if (action === "launcher" || action === "switcher") {
      revealWindow();
      if (storageReady) void storage.update(state => ({ ...state, dock: { ...state.dock, activePanel: action === "launcher" ? "apps" : "switcher" } })).then(() => {
        broadcastState(); sendEvent({ type: "global-shortcut", action });
      });
    }
  }
});

process.on("uncaughtException", error => { console.error("[atlas-shell uncaughtException]", error); void emergencyRecovery(`uncaughtException:${compactError(error)}`); });
process.on("unhandledRejection", reason => { console.error("[atlas-shell unhandledRejection]", reason); void emergencyRecovery(`unhandledRejection:${compactError(reason)}`); });
app.on("second-instance", revealWindow);

app.whenReady().then(async () => {
  registerFastEmergencyShortcut();
  const uncleanTaskbarState = await taskbarService.hasUncleanRecoveryFlag();
  try { await nativeHost.start(uncleanTaskbarState); if (uncleanTaskbarState) await taskbarService.restoreTaskbar(); }
  catch (error) { console.error("[atlas-shell native host]", error); }
  await refreshNativeRuntime(true);
  await initializeStorage(uncleanTaskbarState);
  await publisherService.initialize(developmentMode ? process.cwd() : undefined);
  if (storage.getState().settings.atlasAutoConnect) {
    const atlas = await atlasCoreService.connect(storage.getState().settings.atlasEndpoint);
    await storage.update(state => ({ ...state, atlas }));
  }
  registerIpc();
  createTray();
  configureUpdates();
  await createMainWindow();
  await refreshDeveloperNotifications();
  notificationTimer = setInterval(() => void refreshDeveloperNotifications(), 5 * 60 * 1000);
  systemRefreshTimer = setInterval(() => void refreshSystemStatus(), 4000);
  if (process.env.ATLAS_SHELL_CAPTURE_TARGET === "file-manager") await openFileManager();
  screen.on("display-added", resizeDesktopWindow);
  screen.on("display-removed", resizeDesktopWindow);
  screen.on("display-metrics-changed", resizeDesktopWindow);
});

app.on("before-quit", () => {
  isQuitting = true;
});
app.on("before-quit", event => {
  if (emergencyExitPromise || gracefulShutdownComplete) return;
  event.preventDefault();
  if (gracefulShutdownPromise) return;
  gracefulShutdownPromise = (async () => {
    try {
      taskbarRestorationResult = await taskbarService.restoreTaskbar() ? "success" : "not-required";
    } catch (error) {
      taskbarRestorationResult = "failed";
      console.error("[atlas-shell shutdown] taskbar restoration failed", error);
    }
    await nativeHost.stop().catch(error => console.error("[atlas-shell shutdown] native host stop failed", error));
    gracefulShutdownComplete = true;
    app.quit();
  })();
});
app.on("will-quit", () => {
  if (systemRefreshTimer) clearInterval(systemRefreshTimer);
  systemRefreshTimer = null;
  if (updateTimer) clearInterval(updateTimer);
  updateTimer = null;
  if (notificationTimer) clearInterval(notificationTimer);
  notificationTimer = null;
  if (globalShortcut.isRegistered(fastEmergencyShortcut)) globalShortcut.unregister(fastEmergencyShortcut);
  if (globalShortcut.isRegistered(fallbackEmergencyShortcut)) globalShortcut.unregister(fallbackEmergencyShortcut);
  altF1ShortcutRegistered = false;
  fallbackEmergencyShortcutRegistered = false;
  tray?.destroy();
  tray = null;
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
