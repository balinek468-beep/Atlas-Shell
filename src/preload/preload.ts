import { contextBridge, ipcRenderer, webUtils } from "electron";
import type {
  FileManagerDrive,
  FileManagerEntry,
  FileManagerHome,
  FileOperation,
  BackgroundApplicationAction,
  BackgroundApplicationsSnapshot,
  CleanupMode,
  CleanupResult,
  CleanupScan,
  AtlasConnectionSnapshot,
  DockPanelId,
  DiscoveredApplication,
  LocateExecutableResult,
  NativeActionResult,
  ShellDiagnosticInfo,
  ShellEvent,
  ShellRecoveryEntry,
  ShellNotification,
  ShellSettings,
  ShellSnapshot,
  ShortcutProperties,
  UpdateRuntimeStatus,
  PublisherStatus
} from "../types/shell";

const api = {
  ready: (kind: "shell" | "file-manager" = "shell"): Promise<ShellSnapshot> => ipcRenderer.invoke("shell:renderer-ready", kind),
  getSnapshot: (): Promise<ShellSnapshot> => ipcRenderer.invoke("shell:get-snapshot"),
  updateSettings: (patch: Partial<ShellSettings>): Promise<ShellSettings> =>
    ipcRenderer.invoke("shell:update-settings", patch),
  setActivePanel: (panel: DockPanelId) => ipcRenderer.invoke("shell:set-active-panel", { panel }),
  updateShortcutPosition: (shortcutId: string, position: { column: number; row: number }) =>
    ipcRenderer.invoke("shell:update-shortcut-position", { shortcutId, position }),
  updateFolderPosition: (folderId: string, position: { column: number; row: number }) =>
    ipcRenderer.invoke("shell:update-folder-position", { folderId, position }),
  launchShortcut: (shortcutId: string) => ipcRenderer.invoke("shell:launch-shortcut", { shortcutId }),
  launchApplication: (applicationId: string): Promise<NativeActionResult> => ipcRenderer.invoke("shell:launch-application", { applicationId }),
  getShortcutCandidates: (shortcutId: string): Promise<ShortcutProperties> => ipcRenderer.invoke("shell:get-shortcut-candidates", { shortcutId }),
  bindShortcutTarget: (shortcutId: string, applicationId: string, launch = false) =>
    ipcRenderer.invoke("shell:bind-shortcut-target", { shortcutId, applicationId, launch }),
  locateExecutable: (shortcutId: string): Promise<LocateExecutableResult> =>
    ipcRenderer.invoke("shell:locate-executable", { shortcutId }),
  createFolder: (name: string, position?: { column: number; row: number }, applicationIdentityKeys: string[] = [], shortcutIds: string[] = []) =>
    ipcRenderer.invoke("shell:create-folder", { name, position, applicationIdentityKeys, shortcutIds }),
  updateFolder: (folderId: string, name: string, applicationIdentityKeys: string[], shortcutIds: string[] = []) =>
    ipcRenderer.invoke("shell:update-folder", { folderId, name, applicationIdentityKeys, shortcutIds }),
  deleteFolder: (folderId: string): Promise<NativeActionResult> => ipcRenderer.invoke("shell:delete-folder", { folderId }),
  renameShortcut: (shortcutId: string, name: string) =>
    ipcRenderer.invoke("shell:rename-shortcut", { shortcutId, name }),
  setShortcutHidden: (shortcutId: string, value: boolean) =>
    ipcRenderer.invoke("shell:set-shortcut-hidden", { shortcutId, value }),
  setShortcutPinned: (shortcutId: string, value: boolean) =>
    ipcRenderer.invoke("shell:set-shortcut-pinned", { shortcutId, value }),
  windowAction: (handle: string, action: "activate" | "minimize" | "maximize" | "restore" | "close"): Promise<NativeActionResult> =>
    ipcRenderer.invoke("shell:window-action", { handle, action }),
  openFileManager: (): Promise<void> => ipcRenderer.invoke("shell:open-file-manager"),
  getFileHome: (): Promise<FileManagerHome> => ipcRenderer.invoke("shell:get-file-home"),
  getDrives: (): Promise<FileManagerDrive[]> => ipcRenderer.invoke("shell:get-drives"),
  listDirectory: (path: string, includeHidden: boolean): Promise<FileManagerEntry[]> =>
    ipcRenderer.invoke("shell:list-directory", { path, includeHidden }),
  fileOperation: (operation: FileOperation): Promise<NativeActionResult> => ipcRenderer.invoke("shell:file-operation", operation),
  scanCleanup: (mode: CleanupMode): Promise<CleanupScan> => ipcRenderer.invoke("shell:scan-cleanup", { mode }),
  runCleanup: (mode: CleanupMode): Promise<CleanupResult> => ipcRenderer.invoke("shell:run-cleanup", { mode }),
  connectAtlas: (endpoint: string): Promise<AtlasConnectionSnapshot> => ipcRenderer.invoke("shell:connect-atlas", { endpoint }),
  getPathForFile: (file: File): string => webUtils.getPathForFile(file),
  systemAction: (action:
    | { type: "setVolume"; volume: number }
    | { type: "setMute"; muted: boolean }
    | { type: "setAudioDevice"; deviceId: string }
    | { type: "mediaControl"; action: "previous" | "playPause" | "next" }
    | { type: "openNotificationCenter" }
    | { type: "openSettings"; destination: "sound" | "display" | "network" | "bluetooth" | "power" | "apps" }
    | { type: "openTool"; tool: "fileExplorer" | "taskManager" | "controlPanel" | "startupApps" | "storage" }
  ): Promise<NativeActionResult> => ipcRenderer.invoke("shell:system-action", action),
  powerAction: (action: "lock" | "sleep" | "signOut" | "restart" | "shutdown"): Promise<NativeActionResult> =>
    ipcRenderer.invoke("shell:power-action", { action }),
  refreshNative: (): Promise<ShellSnapshot> => ipcRenderer.invoke("shell:refresh-native"),
  getBackgroundApplications: (): Promise<BackgroundApplicationsSnapshot> => ipcRenderer.invoke("shell:get-background-applications"),
  backgroundAction: (applicationId: string, action: BackgroundApplicationAction): Promise<NativeActionResult> =>
    ipcRenderer.invoke("shell:background-action", { applicationId, action }),
  shellAction: (action: "showDesktop" | "openSettings" | "openDiagnostics" | "restartUi" | "returnToWindows" | "exit" | "showWindowsTray" | "returnToAtlasTaskbar"): Promise<NativeActionResult> =>
    ipcRenderer.invoke("shell:shell-action", { action }),
  rebuildIcons: (mode: "missing" | "all"): Promise<NativeActionResult> => ipcRenderer.invoke("shell:rebuild-icons", { mode }),
  openIconCache: (): Promise<NativeActionResult> => ipcRenderer.invoke("shell:open-icon-cache"),
  copyIconErrors: (): Promise<NativeActionResult> => ipcRenderer.invoke("shell:copy-icon-errors"),
  reportRendererError: (scope: string, message: string, stack?: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke("shell:report-renderer-error", { scope, message, stack }),
  checkForUpdates: (): Promise<UpdateRuntimeStatus> => ipcRenderer.invoke("shell:check-for-updates"),
  installUpdate: (): Promise<NativeActionResult> => ipcRenderer.invoke("shell:install-update"),
  refreshNotifications: (): Promise<ShellNotification[]> => ipcRenderer.invoke("shell:refresh-notifications"),
  markNotificationRead: (id: string): Promise<ShellNotification[]> => ipcRenderer.invoke("shell:mark-notification-read", { id }),
  markAllNotificationsRead: (): Promise<ShellNotification[]> => ipcRenderer.invoke("shell:mark-all-notifications-read"),
  publisherSaveToken: (token: string): Promise<PublisherStatus> => ipcRenderer.invoke("shell:publisher-save-token", { token }),
  publisherPublishNotification: (input: Pick<ShellNotification, "title" | "message" | "level">): Promise<ShellNotification> =>
    ipcRenderer.invoke("shell:publisher-publish-notification", input),
  publisherPublishRelease: (input: { version: string; title: string; notes: string; notificationMessage?: string }): Promise<{ releaseUrl: string }> =>
    ipcRenderer.invoke("shell:publisher-publish-release", input),
  resetLayout: (): Promise<ShellSnapshot> => ipcRenderer.invoke("shell:reset-layout"),
  returnToWindows: () => ipcRenderer.invoke("shell:return-to-windows"),
  triggerEmergencyRecovery: (reason = "renderer_requested_recovery"): Promise<ShellRecoveryEntry> =>
    ipcRenderer.invoke("shell:trigger-recovery", reason),
  exitAndRestore: () => ipcRenderer.invoke("shell:exit-and-restore"),
  getDiagnostics: (): Promise<ShellDiagnosticInfo> => ipcRenderer.invoke("shell:get-diagnostics"),
  onEvent: (listener: (event: ShellEvent) => void) => {
    const wrapped = (_event: Electron.IpcRendererEvent, payload: ShellEvent) => listener(payload);
    ipcRenderer.on("shell:event", wrapped);
    return () => {
      ipcRenderer.removeListener("shell:event", wrapped);
    };
  }
};

contextBridge.exposeInMainWorld("atlasShell", api);

export type AtlasShellApi = typeof api;
