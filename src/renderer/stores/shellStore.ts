import { create } from "zustand";
import type {
  BackgroundApplicationAction,
  BackgroundApplicationsSnapshot,
  DockPanelId,
  LaunchResult,
  NativeActionResult,
  ShellDiagnosticInfo,
  ShellEvent,
  ShellFolder,
  ShellSettings,
  ShellShortcut,
  ShellSnapshot,
  ShortcutProperties
} from "../../types/shell";

type ContextMenuState =
  | { type: "shortcut"; shortcutId: string; x: number; y: number }
  | { type: "desktop"; x: number; y: number }
  | null;

type ShellStore = {
  snapshot: ShellSnapshot | null;
  bootError: string | null;
  toast: string | null;
  selectedShortcutId: string | null;
  openFolderId: string | null;
  folderEditor: { folderId?: string; initialApplicationIdentityKey?: string } | null;
  launcherQuery: string;
  universalQuery: string;
  contextMenu: ContextMenuState;
  diagnostics: ShellDiagnosticInfo | null;
  targetDialog: ShortcutProperties | null;
  launchingIds: string[];
  backgroundApplications: BackgroundApplicationsSnapshot | null;
  backgroundLoading: boolean;
  backgroundError: string | null;
  initialize: () => Promise<void>;
  setSnapshot: (snapshot: ShellSnapshot) => void;
  setToast: (message: string | null) => void;
  setSelectedShortcut: (shortcutId: string | null) => void;
  setOpenFolder: (folderId: string | null) => void;
  setFolderEditor: (editor: { folderId?: string; initialApplicationIdentityKey?: string } | null) => void;
  setLauncherQuery: (query: string) => void;
  setUniversalQuery: (query: string) => void;
  setContextMenu: (menu: ContextMenuState) => void;
  updateSettings: (patch: Partial<ShellSettings>) => Promise<void>;
  setActivePanel: (panel: DockPanelId) => Promise<void>;
  launchShortcut: (shortcutId: string) => Promise<LaunchResult>;
  launchApplication: (applicationId: string) => Promise<void>;
  openTargetDialog: (shortcutId: string) => Promise<void>;
  closeTargetDialog: () => void;
  bindShortcutTarget: (shortcutId: string, applicationId: string, launch?: boolean) => Promise<void>;
  windowAction: (handle: string, action: "activate" | "minimize" | "maximize" | "restore" | "close") => Promise<NativeActionResult | null>;
  refreshNative: () => Promise<void>;
  loadBackgroundApplications: () => Promise<void>;
  runBackgroundAction: (applicationId: string, action: BackgroundApplicationAction) => Promise<void>;
  runShellAction: (action: "showDesktop" | "openSettings" | "openDiagnostics" | "restartUi" | "returnToWindows" | "exit" | "showWindowsTray" | "returnToAtlasTaskbar") => Promise<void>;
  rebuildIcons: (mode: "missing" | "all") => Promise<void>;
  openIconCache: () => Promise<void>;
  copyIconErrors: () => Promise<void>;
  updateShortcutPosition: (shortcutId: string, position: { column: number; row: number }) => Promise<void>;
  updateFolderPosition: (folderId: string, position: { column: number; row: number }) => Promise<void>;
  locateExecutable: (shortcutId: string) => Promise<void>;
  createFolder: (name?: string, position?: { column: number; row: number }, applicationIdentityKeys?: string[], shortcutIds?: string[]) => Promise<ShellFolder | null>;
  updateFolder: (folderId: string, name: string, applicationIdentityKeys: string[], shortcutIds?: string[]) => Promise<void>;
  deleteFolder: (folderId: string) => Promise<void>;
  renameShortcut: (shortcutId: string, name: string) => Promise<void>;
  setShortcutHidden: (shortcutId: string, value: boolean) => Promise<void>;
  setShortcutPinned: (shortcutId: string, value: boolean) => Promise<void>;
  resetLayout: () => Promise<void>;
  returnToWindows: () => Promise<void>;
  triggerEmergencyRecovery: () => Promise<void>;
  exitAndRestore: () => Promise<void>;
  refreshDiagnostics: () => Promise<void>;
};

let unsubscribeFromEvents: (() => void) | null = null;

const describeError = (error: unknown) => (error instanceof Error ? error.message : String(error));

const applyEvent = (event: ShellEvent, set: (patch: Partial<ShellStore>) => void) => {
  if (event.type === "state" || event.type === "runtime") {
    set({ snapshot: event.snapshot });
    return;
  }
  if (event.type === "launch-result") {
    set({ toast: event.result.message });
    return;
  }
  if (event.type === "recovery-status") {
    set({ toast: event.message });
    return;
  }
  if (event.type === "update-status") {
    set({ toast: event.status.state === "ready" ? event.status.message : null });
    return;
  }
  if (event.type === "publisher-status") {
    if (event.status.busy) set({ toast: event.status.message });
    return;
  }
  if (event.type === "file-progress") {
    set({ toast: event.message });
    return;
  }
  if (event.type === "recovery") {
    set({ toast: event.entry.result ?? "Emergency recovery completed. Windows desktop is available." });
    return;
  }
  if (event.type === "global-shortcut") return;
};

export const useShellStore = create<ShellStore>((set, get) => ({
  snapshot: null,
  bootError: null,
  toast: null,
  selectedShortcutId: null,
  openFolderId: null,
  folderEditor: null,
  launcherQuery: "",
  universalQuery: "",
  contextMenu: null,
  diagnostics: null,
  targetDialog: null,
  launchingIds: [],
  backgroundApplications: null,
  backgroundLoading: false,
  backgroundError: null,
  initialize: async () => {
    try {
      if (!unsubscribeFromEvents) {
        unsubscribeFromEvents = window.atlasShell.onEvent((event) => applyEvent(event, set));
      }
      const snapshot = await window.atlasShell.ready();
      set({ snapshot, selectedShortcutId: snapshot.state.shortcuts.find((shortcut) => !shortcut.hidden)?.id ?? null });
    } catch (error) {
      set({ bootError: describeError(error) });
    }
  },
  setSnapshot: (snapshot) => set({ snapshot }),
  setToast: (message) => set({ toast: message }),
  setSelectedShortcut: (shortcutId) => set({ selectedShortcutId: shortcutId }),
  setOpenFolder: (folderId) => set({ openFolderId: folderId }),
  setFolderEditor: (folderEditor) => set({ folderEditor }),
  setLauncherQuery: (query) => set({ launcherQuery: query }),
  setUniversalQuery: (query) => set({ universalQuery: query }),
  setContextMenu: (menu) => set({ contextMenu: menu }),
  updateSettings: async (patch) => {
    try {
      const settings = await window.atlasShell.updateSettings(patch);
      const snapshot = get().snapshot;
      if (snapshot) set({ snapshot: { ...snapshot, state: { ...snapshot.state, settings } } });
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  setActivePanel: async (panel) => {
    try {
      await window.atlasShell.setActivePanel(panel);
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  launchShortcut: async (shortcutId) => {
    set(state => ({ launchingIds: Array.from(new Set([...state.launchingIds, shortcutId])) }));
    try {
      const result = await window.atlasShell.launchShortcut(shortcutId);
      if (result.requiresTargetSelection) {
        const targetDialog = await window.atlasShell.getShortcutCandidates(shortcutId);
        set({ toast: result.message, targetDialog });
      } else set({ toast: result.message });
      return result;
    } catch (error) {
      const message = describeError(error);
      set({ toast: message });
      return { ok: false, shortcutId, message };
    } finally {
      set(state => ({ launchingIds: state.launchingIds.filter(id => id !== shortcutId) }));
    }
  },
  launchApplication: async (applicationId) => {
    set(state => ({ launchingIds: Array.from(new Set([...state.launchingIds, applicationId])) }));
    try {
      const result = await window.atlasShell.launchApplication(applicationId);
      set({ toast: result.message });
    } catch (error) {
      set({ toast: describeError(error) });
    } finally {
      set(state => ({ launchingIds: state.launchingIds.filter(id => id !== applicationId) }));
    }
  },
  openTargetDialog: async (shortcutId) => {
    try {
      set({ targetDialog: await window.atlasShell.getShortcutCandidates(shortcutId) });
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  closeTargetDialog: () => set({ targetDialog: null }),
  bindShortcutTarget: async (shortcutId, applicationId, launch = false) => {
    try {
      const result = await window.atlasShell.bindShortcutTarget(shortcutId, applicationId, launch);
      set({ targetDialog: null, toast: launch && result && typeof result === "object" && "message" in result ? String(result.message) : "Application target changed." });
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  windowAction: async (handle, action) => {
    try {
      const result = await window.atlasShell.windowAction(handle, action);
      set({ toast: result.message });
      return result;
    } catch (error) {
      set({ toast: describeError(error) });
      return null;
    }
  },
  refreshNative: async () => {
    try {
      const snapshot = await window.atlasShell.refreshNative();
      set({ snapshot, toast: "Application index refreshed." });
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  loadBackgroundApplications: async () => {
    set({ backgroundLoading: true, backgroundError: null });
    try {
      set({ backgroundApplications: await window.atlasShell.getBackgroundApplications() });
    } catch (error) {
      void window.atlasShell.reportRendererError("background-applications", describeError(error));
      set({ backgroundApplications: null, backgroundError: describeError(error) });
    } finally {
      set({ backgroundLoading: false });
    }
  },
  runBackgroundAction: async (applicationId, action) => {
    try {
      const result = await window.atlasShell.backgroundAction(applicationId, action);
      set({ toast: result.message });
      await get().loadBackgroundApplications();
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  runShellAction: async (action) => {
    try {
      const result = await window.atlasShell.shellAction(action);
      set({ toast: result.message });
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  rebuildIcons: async (mode) => {
    try {
      set({ toast: mode === "all" ? "Rebuilding all application icons..." : "Rebuilding missing application icons..." });
      const result = await window.atlasShell.rebuildIcons(mode);
      set({ toast: result.message });
      await get().refreshDiagnostics();
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  openIconCache: async () => {
    try {
      const result = await window.atlasShell.openIconCache();
      set({ toast: result.message });
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  copyIconErrors: async () => {
    try {
      const result = await window.atlasShell.copyIconErrors();
      set({ toast: result.message });
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  updateShortcutPosition: async (shortcutId, position) => {
    try {
      await window.atlasShell.updateShortcutPosition(shortcutId, position);
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  updateFolderPosition: async (folderId, position) => {
    try {
      await window.atlasShell.updateFolderPosition(folderId, position);
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  locateExecutable: async (shortcutId) => {
    try {
      const result = await window.atlasShell.locateExecutable(shortcutId);
      set({ toast: result.message });
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  createFolder: async (name = "New Folder", position, applicationIdentityKeys = [], shortcutIds = []) => {
    try {
      const folder = await window.atlasShell.createFolder(name, position, applicationIdentityKeys, shortcutIds);
      set({ toast: `${folder.name} created.` });
      return folder;
    } catch (error) {
      set({ toast: describeError(error) });
      return null;
    }
  },
  updateFolder: async (folderId, name, applicationIdentityKeys, shortcutIds = []) => {
    try {
      await window.atlasShell.updateFolder(folderId, name, applicationIdentityKeys, shortcutIds);
      set({ folderEditor: null, toast: `${name} updated.` });
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  deleteFolder: async (folderId) => {
    try {
      const result = await window.atlasShell.deleteFolder(folderId);
      set({ openFolderId: null, folderEditor: null, toast: result.message });
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  renameShortcut: async (shortcutId, name) => {
    try {
      await window.atlasShell.renameShortcut(shortcutId, name);
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  setShortcutHidden: async (shortcutId, value) => {
    try {
      await window.atlasShell.setShortcutHidden(shortcutId, value);
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  setShortcutPinned: async (shortcutId, value) => {
    try {
      await window.atlasShell.setShortcutPinned(shortcutId, value);
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  resetLayout: async () => {
    try {
      const snapshot = await window.atlasShell.resetLayout();
      set({ snapshot, toast: "Desktop layout reset." });
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  returnToWindows: async () => {
    try {
      const result = await window.atlasShell.returnToWindows();
      set({ toast: result.message });
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  triggerEmergencyRecovery: async () => {
    try {
      await window.atlasShell.triggerEmergencyRecovery("renderer_button");
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  exitAndRestore: async () => {
    try {
      await window.atlasShell.exitAndRestore();
    } catch (error) {
      set({ toast: describeError(error) });
    }
  },
  refreshDiagnostics: async () => {
    try {
      const diagnostics = await window.atlasShell.getDiagnostics();
      set({ diagnostics });
    } catch (error) {
      set({ toast: describeError(error) });
    }
  }
}));

export const selectVisibleShortcuts = (snapshot: ShellSnapshot | null): ShellShortcut[] =>
  snapshot?.state.shortcuts.filter((shortcut) => !shortcut.hidden) ?? [];
