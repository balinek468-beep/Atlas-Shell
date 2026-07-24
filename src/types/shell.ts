export type AtlasConnectionState =
  | "offline"
  | "discovering"
  | "connecting"
  | "connected"
  | "degraded"
  | "error";

export type AtlasCapabilities = {
  voice: boolean;
  memory: boolean;
  devices: boolean;
  tv: boolean;
  automation: boolean;
  intelligentSearch: boolean;
};

export type PerformanceProfile = "high-quality" | "balanced" | "performance";
export type WallpaperStyle = "obsidian" | "silk" | "graphite";
export type CursorStyle = "system" | "refined";
export type DesktopLayoutPreset = "focused" | "standard" | "dense";
export type DesktopAlignment = "left" | "right";
export type DesktopWidgetId =
  | "workspace"
  | "windows"
  | "recent"
  | "local-controls"
  | "calendar"
  | "focus"
  | "storage"
  | "clock"
  | "performance"
  | "battery"
  | "network"
  | "audio"
  | "uptime"
  | "quick-launch"
  | "notifications"
  | "atlas-status";
export type DesktopGeometry = "soft" | "sharp" | "technical";
export type WidgetStyle = "glass" | "solid" | "outline";
export type WidgetDensity = "stack" | "mosaic";
export type DockAlignment = "left" | "center" | "right";
export type DockSize = "compact" | "expanded";
export type AccentTone = "ivory" | "frost" | "sage" | "rose";
export type SurfaceStyle = "smoked" | "clear" | "solid";
export type GridGuideMode = "edit" | "always" | "off";
export type DockStyle = "floating" | "edge";
export type DockPanelId =
  | "home"
  | "apps"
  | "search"
  | "media"
  | "devices"
  | "notifications"
  | "background"
  | "atlas"
  | "quick"
  | "settings"
  | "diagnostics"
  | "switcher"
  | null;

export type LaunchKind =
  | "known"
  | "path"
  | "protocol"
  | "windowsSettings"
  | "folder"
  | "shellSettings"
  | "atlasFiles"
  | "application";

export type ShortcutTargetType =
  | "detectedApplication"
  | "manualExecutable"
  | "startMenuShortcut"
  | "packagedApplication"
  | "folder"
  | "windowsSettings"
  | "shellAction";

export type ShortcutTargetBinding = {
  type: ShortcutTargetType;
  applicationId?: string;
  resolvedPath?: string;
  arguments?: string;
  workingDirectory?: string;
  appUserModelId?: string;
  source: string;
  displayName: string;
};

export type ShellShortcutLaunch = {
  kind: LaunchKind;
  target?: string;
  known?: "explorer";
};

export type DesktopPosition = {
  column: number;
  row: number;
};

export type ShellShortcut = {
  id: string;
  name: string;
  icon: string;
  kind: "app" | "folder" | "system";
  launch: ShellShortcutLaunch;
  position: DesktopPosition;
  pinnedToDock: boolean;
  hidden: boolean;
  availability: "available" | "missing" | "placeholder";
  statusLabel?: string;
  executablePath?: string;
  folderId?: string;
  targetBinding?: ShortcutTargetBinding;
  applicationSource?: string;
  appUserModelId?: string;
  iconDataUrl?: string;
  lastLaunchError?: string;
};

export type DiscoveredApplication = {
  id: string;
  identityKey: string;
  displayName: string;
  targetType: "executable" | "startMenuShortcut" | "packaged";
  launchPath: string;
  executablePath: string | null;
  arguments: string | null;
  workingDirectory: string | null;
  iconSource: string | null;
  iconDataUrl: string | null;
  appUserModelId: string | null;
  source: string;
  available: boolean;
};

export type TrackedWindow = {
  handle: string;
  processId: number;
  executablePath: string | null;
  title: string;
  applicationName: string;
  applicationId: string | null;
  identityKey: string | null;
  iconDataUrl: string | null;
  minimized: boolean;
  foreground: boolean;
  monitor: string;
  visible: boolean;
};

export type ShellSystemApplication = {
  applicationId: "atlas-shell";
  identityKey: "atlas-shell";
  displayName: "ATLAS Shell";
  applicationType: "shell-system";
  executablePath: string;
  runtimeState: "development" | "packaged";
  processId: number;
  nativeWindowHandles: string[];
  iconDataUrl: string | null;
};

export type BackgroundApplicationCategory = "tray" | "startup" | "shell-service" | "background";

export type BackgroundApplication = {
  id: string;
  identityKey: string;
  displayName: string;
  categories: BackgroundApplicationCategory[];
  iconDataUrl: string | null;
  processCount: number;
  backgroundStatus: "running" | "not-running" | "shell-service";
  trayStatus: "detected" | "not-detected" | "unavailable";
  startupStatus: "enabled" | "disabled" | "not-configured" | "unavailable";
  executablePath: string | null;
  publisher: string | null;
  canOpen: boolean;
  canClose: boolean;
  canTerminate: boolean;
  canOpenLocation: boolean;
  canOpenProperties: boolean;
  canDisableStartup: boolean;
  protected: boolean;
};

export type BackgroundApplicationsSnapshot = {
  applications: BackgroundApplication[];
  trayEnumerationAvailable: boolean;
  capturedAt: number;
};

export type BackgroundApplicationAction = "open" | "close" | "endTask" | "openLocation" | "properties" | "disableStartup";

export type IconExtractionError = {
  identityKey: string;
  source: string;
  message: string;
  time: number;
};

export type IconCacheDiagnostics = {
  cachePath: string;
  cachedVariantCount: number;
  extractionErrorCount: number;
  extractionErrors: IconExtractionError[];
};

export type AudioDevice = { id: string; name: string; isDefault: boolean };

export type SystemControlSnapshot = {
  volume: number;
  muted: boolean;
  audioDevices: AudioDevice[];
  batteryPercent: number | null;
  onAcPower: boolean;
  networkStatus: string;
  networkName: string | null;
  brightnessSupported: boolean;
  bluetoothSupported: boolean;
  cpuPercent: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  systemDriveAvailableBytes: number | null;
  systemDriveTotalBytes: number | null;
  processCount: number;
  uptimeSeconds: number;
};

export type NativeHostState = {
  connection: "starting" | "connected" | "reconnecting" | "degraded" | "unavailable";
  version: string | null;
  runtime: string | null;
  pipeSecurity: string | null;
  globalShortcuts: Record<string, boolean>;
  lastError: string | null;
};

export type TaskbarRuntimeState = {
  hidden: boolean;
  windowsTaskbarVisible: boolean;
  recoveryArmed: boolean;
  temporaryWindowsTrayMode: boolean;
};

export type ShellFolder = {
  id: string;
  name: string;
  shortcutIds: string[];
  applicationIdentityKeys: string[];
  position: DesktopPosition;
};

export type ShellSettings = {
  performanceProfile: PerformanceProfile;
  wallpaperStyle: WallpaperStyle;
  accentTone: AccentTone;
  surfaceStyle: SurfaceStyle;
  ambientIntensity: number;
  cursorStyle: CursorStyle;
  reduceMotion: boolean;
  reduceTransparency: boolean;
  glassIntensity: number;
  surfaceOpacity: number;
  desktopDimming: number;
  cornerRadiusScale: number;
  iconSize: number;
  textScale: number;
  desktopLayoutPreset: DesktopLayoutPreset;
  desktopAlignment: DesktopAlignment;
  gridDensity: "comfortable" | "standard" | "tight";
  gridGuideMode: GridGuideMode;
  alignToGrid: boolean;
  showDesktopShortcuts: boolean;
  showWidgets: boolean;
  desktopWidgets: DesktopWidgetId[];
  desktopGeometry: DesktopGeometry;
  widgetStyle: WidgetStyle;
  widgetDensity: WidgetDensity;
  dockAlignment: DockAlignment;
  dockSize: DockSize;
  dockStyle: DockStyle;
  dockMagnification: number;
  dockAutoHide: boolean;
  showDockLabels: boolean;
  motionIntensity: number;
  ambientAnimation: boolean;
  cursorLighting: boolean;
  startWithWindows: boolean;
  hideWindowsTaskbar: boolean;
  selectedDisplayId: string | null;
  atlasAutoConnect: boolean;
  atlasEndpoint: string;
  diagnosticsOverlay: boolean;
};

export type AtlasConnectionSnapshot = {
  state: AtlasConnectionState;
  capabilities: AtlasCapabilities;
  lastCheckedAt: number | null;
  message: string;
};

export type ShellDockState = {
  activePanel: DockPanelId;
  pinnedShortcutIds: string[];
};

export type ShellRecoveryEntry = {
  time: number;
  reason: string;
  taskbarRestoreAttempted: boolean;
  windowHidden: boolean;
  taskbarRestored?: boolean;
  result?: string;
};

export type ShellNotification = {
  id: string;
  source: "system" | "developer" | "update";
  level: "info" | "success" | "warning" | "critical";
  title: string;
  message: string;
  time: number;
  read: boolean;
  actionUrl?: string;
};

export type UpdateRuntimeStatus = {
  state: "disabled" | "idle" | "checking" | "available" | "downloading" | "ready" | "current" | "error" | "portable-manual";
  message: string;
  currentVersion: string;
  availableVersion: string | null;
  progressPercent: number | null;
};

export type PublisherStatus = {
  enabled: boolean;
  tokenConfigured: boolean;
  sourceRoot: string | null;
  repository: string;
  busy: boolean;
  message: string;
};

export type ShellState = {
  schemaVersion: 1;
  settings: ShellSettings;
  shortcuts: ShellShortcut[];
  folders: ShellFolder[];
  dock: ShellDockState;
  recentShortcutIds: string[];
  lastStableLayoutSavedAt: number;
  atlas: AtlasConnectionSnapshot;
  notifications: ShellNotification[];
  recoveryLog: ShellRecoveryEntry[];
};

export type DisplayInfo = {
  id: string;
  label: string;
  bounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  scaleFactor: number;
  primary: boolean;
};

export type ShellSnapshot = {
  state: ShellState;
  displays: DisplayInfo[];
  platform: NodeJS.Platform;
  appVersion: string;
  storagePath: string;
  developmentMode: boolean;
  emergencyShortcut: string;
  taskbarControlAvailable: boolean;
  applications: DiscoveredApplication[];
  windows: TrackedWindow[];
  shellApplication: ShellSystemApplication;
  nativeHost: NativeHostState;
  systemControls: SystemControlSnapshot | null;
  taskbar: TaskbarRuntimeState;
  update: UpdateRuntimeStatus;
  publisher: PublisherStatus;
};

export type LaunchResult = {
  ok: boolean;
  message: string;
  shortcutId?: string;
  applicationId?: string;
  requiresTargetSelection?: boolean;
  candidates?: DiscoveredApplication[];
  action?: "open-settings" | "change-target" | "retry" | "open-files";
};

export type ShellEvent =
  | { type: "state"; snapshot: ShellSnapshot }
  | { type: "launch-result"; result: LaunchResult }
  | { type: "recovery"; entry: ShellRecoveryEntry }
  | { type: "recovery-status"; message: string }
  | { type: "file-progress"; state: "running" | "completed" | "failed"; message: string; command: string }
  | { type: "update-status"; status: UpdateRuntimeStatus }
  | { type: "publisher-status"; status: PublisherStatus }
  | { type: "runtime"; snapshot: ShellSnapshot }
  | { type: "global-shortcut"; action: "launcher" | "switcher" | "emergency" };

export type LocateExecutableResult = {
  ok: boolean;
  shortcut?: ShellShortcut;
  message: string;
};

export type FolderPositionUpdate = {
  folderId: string;
  position: DesktopPosition;
};

export type ShellDiagnosticInfo = {
  appVersion: string;
  storagePath: string;
  platform: NodeJS.Platform;
  atlasState: AtlasConnectionState;
  performanceProfile: PerformanceProfile;
  hideWindowsTaskbar: boolean;
  lastStableLayoutSavedAt: number;
  recoveryCount: number;
  nativeHostConnection: NativeHostState["connection"];
  nativeHostVersion: string | null;
  applicationIndexStatus: string;
  detectedApplicationCount: number;
  trackedWindowCount: number;
  customTaskbarState: string;
  windowsTaskbarState: string;
  recoveryState: string;
  globalShortcutStatus: Record<string, boolean>;
  altF1ShortcutRegistered: boolean;
  fallbackEmergencyShortcut: string;
  fallbackEmergencyShortcutRegistered: boolean;
  existingRecoveryShortcutRegistered: boolean;
  lastRecoveryTrigger: string | null;
  lastRecoveryResult: string | null;
  taskbarRestorationResult: string | null;
  lastNativeError: string | null;
  logsPath: string;
  iconCachePath: string;
  cachedIconVariantCount: number;
  iconExtractionErrorCount: number;
  iconExtractionErrors: IconExtractionError[];
  unresolvedApplicationIdentities: string[];
  updateStatus: string;
  updateChannelConfigured: boolean;
};

export type ShortcutProperties = {
  shortcut: ShellShortcut;
  candidates: DiscoveredApplication[];
};

export type FileManagerHome = {
  homePath: string;
  desktopPath: string;
  documentsPath: string;
  downloadsPath: string;
  picturesPath: string;
  musicPath: string;
  videosPath: string;
};

export type FileManagerDrive = {
  name: string;
  rootPath: string;
  driveType: string;
  availableBytes: number | null;
  totalBytes: number | null;
};

export type FileManagerEntry = {
  name: string;
  fullPath: string;
  isDirectory: boolean;
  size: number;
  modifiedAt: number;
  extension: string;
  hidden: boolean;
  iconDataUrl: string | null;
};

export type FileOperation =
  | { type: "createFolder"; parentPath: string; name: string }
  | { type: "rename"; source: string; destination: string }
  | { type: "copy" | "move"; source: string; destination: string }
  | { type: "duplicate" | "properties" | "open" | "openInExplorer"; path: string }
  | { type: "delete"; paths: string[]; permanent: boolean };

export type NativeActionResult = { message: string; [key: string]: unknown };

export type CleanupMode = "safe" | "standard" | "thorough";

export type CleanupLocationResult = {
  id: string;
  label: string;
  path: string;
  scannedFiles: number;
  eligibleFiles: number;
  eligibleBytes: number;
  skippedFiles: number;
  truncated: boolean;
};

export type CleanupScan = {
  mode: CleanupMode;
  minimumAgeHours: number;
  locations: CleanupLocationResult[];
  eligibleFiles: number;
  eligibleBytes: number;
  scannedAt: number;
};

export type CleanupResult = {
  mode: CleanupMode;
  deletedFiles: number;
  freedBytes: number;
  skippedFiles: number;
  completedAt: number;
  message: string;
};
