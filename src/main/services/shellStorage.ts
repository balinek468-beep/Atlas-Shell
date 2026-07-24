import { app } from "electron";
import { copyFile, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { ShellSettings, ShellState } from "../../types/shell";

const currentSchemaVersion = 1 as const;

const defaultSettings: ShellSettings = {
  performanceProfile: "balanced",
  wallpaperStyle: "obsidian",
  accentTone: "ivory",
  surfaceStyle: "smoked",
  ambientIntensity: 0.72,
  cursorStyle: "refined",
  reduceMotion: false,
  reduceTransparency: false,
  glassIntensity: 0.66,
  surfaceOpacity: 0.56,
  desktopDimming: 0.18,
  cornerRadiusScale: 1,
  iconSize: 76,
  textScale: 1,
  desktopLayoutPreset: "standard",
  desktopAlignment: "left",
  gridDensity: "standard",
  gridGuideMode: "edit",
  alignToGrid: true,
  showDesktopShortcuts: true,
  showWidgets: true,
  desktopWidgets: ["workspace", "windows", "calendar", "focus", "recent", "local-controls", "storage", "performance"],
  desktopGeometry: "technical",
  widgetStyle: "glass",
  widgetDensity: "mosaic",
  dockAlignment: "center",
  dockSize: "expanded",
  dockStyle: "floating",
  dockMagnification: 0.42,
  dockAutoHide: false,
  showDockLabels: true,
  motionIntensity: 0.75,
  ambientAnimation: true,
  cursorLighting: true,
  startWithWindows: false,
  hideWindowsTaskbar: false,
  selectedDisplayId: null,
  atlasAutoConnect: false,
  atlasEndpoint: "http://localhost:7777",
  diagnosticsOverlay: false
};

export const createDefaultShellState = (atlasRepoRoot: string): ShellState => ({
  schemaVersion: currentSchemaVersion,
  settings: defaultSettings,
  shortcuts: [
    { id: "discord", name: "Discord", icon: "DS", kind: "app", launch: { kind: "protocol", target: "discord://" }, position: { column: 0, row: 0 }, pinnedToDock: true, hidden: false, availability: "available", statusLabel: "Protocol launch" },
    { id: "opera", name: "Opera", icon: "OP", kind: "app", launch: { kind: "path" }, position: { column: 1, row: 0 }, pinnedToDock: true, hidden: false, availability: "missing" },
    { id: "steam", name: "Steam", icon: "ST", kind: "app", launch: { kind: "path" }, position: { column: 2, row: 0 }, pinnedToDock: true, hidden: false, availability: "missing" },
    { id: "spotify", name: "Spotify", icon: "SP", kind: "app", launch: { kind: "path" }, position: { column: 0, row: 1 }, pinnedToDock: true, hidden: false, availability: "missing" },
    { id: "vscode", name: "Visual Studio Code", icon: "VC", kind: "app", launch: { kind: "path" }, position: { column: 1, row: 1 }, pinnedToDock: true, hidden: false, availability: "missing" },
    { id: "explorer", name: "File Explorer", icon: "FE", kind: "system", launch: { kind: "known", known: "explorer" }, position: { column: 2, row: 1 }, pinnedToDock: true, hidden: false, availability: "available", statusLabel: "Windows" },
    { id: "windows-settings", name: "Windows Settings", icon: "WS", kind: "system", launch: { kind: "windowsSettings", target: "ms-settings:" }, position: { column: 0, row: 2 }, pinnedToDock: false, hidden: false, availability: "available", statusLabel: "Windows" },
    { id: "atlas-project", name: "ATLAS Project", icon: "AP", kind: "system", launch: { kind: "folder", target: atlasRepoRoot }, position: { column: 1, row: 2 }, pinnedToDock: false, hidden: false, availability: "available", statusLabel: "Folder" },
    { id: "atlas", name: "ATLAS", icon: "AT", kind: "app", launch: { kind: "path" }, position: { column: 2, row: 2 }, pinnedToDock: true, hidden: false, availability: "missing", statusLabel: "Optional" },
    { id: "shell-settings", name: "ATLAS Shell Settings", icon: "AS", kind: "system", launch: { kind: "shellSettings" }, position: { column: 0, row: 3 }, pinnedToDock: true, hidden: false, availability: "available", statusLabel: "Local" }
  ],
  folders: [
    { id: "daily", name: "Daily Stack", shortcutIds: ["discord", "spotify", "vscode"], applicationIdentityKeys: [], position: { column: 3, row: 0 } }
  ],
  dock: {
    activePanel: null,
    pinnedShortcutIds: ["explorer", "vscode", "spotify", "discord", "atlas", "shell-settings"]
  },
  recentShortcutIds: [],
  lastStableLayoutSavedAt: Date.now(),
  atlas: {
    state: "offline",
    capabilities: { voice: false, memory: false, devices: false, tv: false, automation: false, intelligentSearch: false },
    lastCheckedAt: null,
    message: "Shell running locally"
  },
  notifications: [],
  recoveryLog: []
});

const isShellState = (value: unknown): value is ShellState => {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<ShellState>;
  return state.schemaVersion === currentSchemaVersion &&
    Array.isArray(state.shortcuts) &&
    Array.isArray(state.folders) &&
    Array.isArray(state.recentShortcutIds) &&
    Array.isArray(state.recoveryLog) &&
    Boolean(state.settings && typeof state.settings === "object") &&
    Boolean(state.dock && typeof state.dock === "object") &&
    Boolean(state.atlas && typeof state.atlas === "object");
};

export class ShellStorage {
  private state: ShellState | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly storagePath: string,
    private readonly atlasRepoRoot: string
  ) {}

  static create(atlasRepoRoot: string): ShellStorage {
    const storagePath = path.join(app.getPath("userData"), "shell-state-v1.json");
    return new ShellStorage(storagePath, atlasRepoRoot);
  }

  get path(): string {
    return this.storagePath;
  }

  async load(): Promise<ShellState> {
    await mkdir(path.dirname(this.storagePath), { recursive: true });

    const backupPath = `${this.storagePath}.bak`;
    for (const candidatePath of [this.storagePath, backupPath]) {
      try {
        const parsed = JSON.parse(await readFile(candidatePath, "utf8")) as unknown;
        if (!isShellState(parsed)) continue;
        this.state = this.hydrate(parsed);
        if (candidatePath === backupPath) {
          await copyFile(backupPath, this.storagePath);
          await this.save(this.state);
        }
        return this.state;
      } catch {
        // Try the durable backup before creating a new profile.
      }
    }

    this.state = createDefaultShellState(this.atlasRepoRoot);
    await this.save(this.state);
    return this.state;
  }

  getState(): ShellState {
    if (!this.state) {
      this.state = createDefaultShellState(this.atlasRepoRoot);
    }
    return this.state;
  }

  async save(nextState: ShellState): Promise<ShellState> {
    const hydrated: ShellState = { ...nextState, schemaVersion: currentSchemaVersion, lastStableLayoutSavedAt: Date.now() };
    const operation = this.writeQueue.then(() => this.persist(hydrated));
    this.writeQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  async update(mutator: (state: ShellState) => ShellState): Promise<ShellState> {
    const operation = this.writeQueue.then(() => {
      const next = mutator(this.getState());
      return this.persist({ ...next, schemaVersion: currentSchemaVersion, lastStableLayoutSavedAt: Date.now() });
    });
    this.writeQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async persist(hydrated: ShellState): Promise<ShellState> {
    await mkdir(path.dirname(this.storagePath), { recursive: true });
    const temporaryPath = `${this.storagePath}.${process.pid}.${Date.now()}.tmp`;
    const backupPath = `${this.storagePath}.bak`;
    const handle = await open(temporaryPath, "wx");
    try {
      await handle.writeFile(`${JSON.stringify(hydrated, null, 2)}\n`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await copyFile(this.storagePath, backupPath);
    } catch {
      // The first successful save has no previous state to preserve.
    }
    try {
      await rename(temporaryPath, this.storagePath);
    } catch (error) {
      await rm(temporaryPath, { force: true });
      throw error;
    }
    this.state = hydrated;
    return hydrated;
  }

  private hydrate(parsed: ShellState): ShellState {
    const legacyWidgetProfile = parsed.settings.desktopGeometry === undefined;
    const migratedWidgets = Array.from(new Set([
      ...(parsed.settings.desktopWidgets ?? defaultSettings.desktopWidgets),
      ...(legacyWidgetProfile ? ["windows", "performance"] : [])
    ])).slice(0, 16) as ShellSettings["desktopWidgets"];
    const shortcuts = parsed.shortcuts.map((shortcut) => shortcut.id === "explorer" && (shortcut.launch.kind === "known" || shortcut.launch.kind === "atlasFiles")
      ? { ...shortcut, launch: { kind: "known" as const, known: "explorer" as const }, statusLabel: "Windows" }
      : shortcut);
    return {
      ...parsed,
      shortcuts,
      folders: parsed.folders.map(folder => ({ ...folder, applicationIdentityKeys: folder.applicationIdentityKeys ?? [] })),
      settings: { ...defaultSettings, ...parsed.settings, desktopWidgets: migratedWidgets },
      atlas: {
        ...parsed.atlas,
        state: "offline",
        message: "Shell running locally",
        capabilities: { voice: false, memory: false, devices: false, tv: false, automation: false, intelligentSearch: false }
      },
      notifications: Array.isArray(parsed.notifications) ? parsed.notifications.slice(0, 200) : []
    };
  }
}
