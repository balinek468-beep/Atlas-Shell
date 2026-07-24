import { existsSync } from "node:fs";
import path from "node:path";
import type {
  DiscoveredApplication,
  LaunchResult,
  ShellShortcut,
  ShortcutTargetBinding
} from "../../types/shell";
import type { NativeHostClient } from "./nativeHostClient";

const managedShortcutIds = new Set(["discord", "opera", "steam", "spotify", "vscode", "atlas"]);

const identityMatchers: Record<string, Array<(app: DiscoveredApplication) => boolean>> = {
  discord: [app => /(^|\s)discord($|\s)/i.test(app.displayName) || /discord\.exe$/i.test(app.executablePath ?? "")],
  opera: [app => /(^|\s)opera(\s+gx)?($|\s)/i.test(app.displayName) || /opera.*\\(launcher|opera)\.exe$/i.test(app.executablePath ?? "")],
  steam: [app => /(^|\s)steam($|\s)/i.test(app.displayName) || /steam\.exe$/i.test(app.executablePath ?? "")],
  spotify: [app => /(^|\s)spotify($|\s)/i.test(app.displayName) || /spotify\.exe$/i.test(app.executablePath ?? "")],
  vscode: [
    app => /visual studio code/i.test(app.displayName),
    app => /(^|\\)code\.exe$/i.test(app.executablePath ?? "") && !/visual studio/i.test(app.displayName.replace(/visual studio code/gi, ""))
  ],
  atlas: [app => /atlas desktop/i.test(app.displayName) || /atlas desktop.*\.exe$/i.test(app.executablePath ?? "")]
};

const sourcePriority = (application: DiscoveredApplication): number => {
  if (application.source === "manual") return 0;
  if (application.targetType === "startMenuShortcut") return 1;
  if (application.source.startsWith("app-paths")) return 2;
  if (application.targetType === "packaged") return 3;
  return 4;
};

const bestApplicationPerIdentity = (applications: DiscoveredApplication[]): DiscoveredApplication[] => {
  const grouped = new Map<string, DiscoveredApplication>();
  for (const application of applications) {
    const current = grouped.get(application.identityKey);
    if (!current) {
      grouped.set(application.identityKey, application);
      continue;
    }
    const currentScore = (current.iconDataUrl ? 0 : 10) + sourcePriority(current);
    const candidateScore = (application.iconDataUrl ? 0 : 10) + sourcePriority(application);
    if (candidateScore < currentScore) grouped.set(application.identityKey, application);
  }
  return Array.from(grouped.values());
};

export const expandEnvironmentPath = (input: string, shellRoot: string): string => {
  const expanded = input.replace(/%([^%]+)%/g, (_match, key: string) => {
    const entry = Object.entries(process.env).find(([name]) => name.toUpperCase() === key.toUpperCase());
    return entry?.[1] ?? "";
  });
  return path.isAbsolute(expanded) ? path.normalize(expanded) : path.normalize(path.resolve(shellRoot, expanded));
};

export const candidatesForShortcut = (
  shortcut: ShellShortcut,
  applications: DiscoveredApplication[]
): DiscoveredApplication[] => {
  const matchers = identityMatchers[shortcut.id] ?? [app => app.displayName.toLowerCase().includes(shortcut.name.toLowerCase())];
  const matches = bestApplicationPerIdentity(applications.filter(app => app.available && matchers.some(match => match(app))));
  return matches.sort((left, right) => {
    const leftExact = left.displayName.localeCompare(shortcut.name, undefined, { sensitivity: "base" }) === 0 ? 0 : 1;
    const rightExact = right.displayName.localeCompare(shortcut.name, undefined, { sensitivity: "base" }) === 0 ? 0 : 1;
    return leftExact - rightExact || left.displayName.localeCompare(right.displayName) || left.source.localeCompare(right.source);
  });
};

const bindingFromApplication = (application: DiscoveredApplication): ShortcutTargetBinding => ({
  type: application.targetType === "packaged" ? "packagedApplication" : application.targetType === "startMenuShortcut" ? "startMenuShortcut" : "detectedApplication",
  applicationId: application.id,
  resolvedPath: application.executablePath ?? application.launchPath,
  arguments: application.arguments ?? undefined,
  workingDirectory: application.workingDirectory ?? undefined,
  appUserModelId: application.appUserModelId ?? undefined,
  source: application.source,
  displayName: application.displayName
});

export const bindShortcutToApplication = (shortcut: ShellShortcut, application: DiscoveredApplication): ShellShortcut => ({
  ...shortcut,
  launch: { kind: "application" },
  targetBinding: bindingFromApplication(application),
  executablePath: application.executablePath ?? undefined,
  applicationSource: application.source,
  appUserModelId: application.appUserModelId ?? undefined,
  iconDataUrl: application.iconDataUrl ?? shortcut.iconDataUrl,
  availability: application.available ? "available" : "missing",
  statusLabel: application.available ? application.displayName : "Target unavailable",
  lastLaunchError: undefined
});

export const refreshShortcutBindings = (
  shortcuts: ShellShortcut[],
  applications: DiscoveredApplication[],
  shellRoot: string
): ShellShortcut[] => shortcuts.map(shortcut => {
  if (shortcut.launch.kind === "folder" && shortcut.launch.target) {
    const folderPath = expandEnvironmentPath(shortcut.launch.target, shellRoot);
    return { ...shortcut, availability: existsSync(folderPath) ? "available" : "missing", statusLabel: existsSync(folderPath) ? "Folder" : "Folder missing" };
  }
  if (!managedShortcutIds.has(shortcut.id)) return { ...shortcut, availability: shortcut.availability === "placeholder" ? "placeholder" : "available" };

  if (shortcut.targetBinding?.applicationId) {
    const application = applications.find(app => app.id === shortcut.targetBinding?.applicationId);
    if (application) {
      const rebound = bindShortcutToApplication(shortcut, application);
      return shortcut.targetBinding.type === "manualExecutable"
        ? { ...rebound, targetBinding: { ...rebound.targetBinding!, type: "manualExecutable", source: "manual" }, applicationSource: "manual", statusLabel: "Manual target" }
        : rebound;
    }
    return { ...shortcut, availability: "missing", statusLabel: "Selected target is stale", lastLaunchError: "The selected application is no longer installed." };
  }

  if (shortcut.targetBinding?.type === "manualExecutable" && shortcut.targetBinding.resolvedPath) {
    const available = existsSync(shortcut.targetBinding.resolvedPath);
    return { ...shortcut, executablePath: shortcut.targetBinding.resolvedPath, availability: available ? "available" : "missing", statusLabel: available ? "Manual target" : "Manual target is stale" };
  }

  const candidates = candidatesForShortcut(shortcut, applications);
  if (candidates.length === 1) return bindShortcutToApplication(shortcut, candidates[0]);
  if (candidates.length > 1) return {
    ...shortcut,
    iconDataUrl: candidates.find(candidate => candidate.iconDataUrl)?.iconDataUrl ?? shortcut.iconDataUrl,
    availability: "missing",
    statusLabel: `Choose from ${candidates.length} applications`
  };
  return { ...shortcut, availability: "missing", statusLabel: "Application not found" };
});

export const launchBoundShortcut = async (
  shortcut: ShellShortcut,
  applications: DiscoveredApplication[],
  nativeHost: NativeHostClient,
  openShellSettings: () => void,
  openFileExplorer: () => Promise<void>,
  shellRoot: string
): Promise<LaunchResult> => {
  if (shortcut.hidden) return { ok: false, shortcutId: shortcut.id, message: `${shortcut.name} is hidden from the desktop.` };
  if (shortcut.launch.kind === "shellSettings") {
    openShellSettings();
    return { ok: true, shortcutId: shortcut.id, message: "Opening Shell Settings." };
  }
  if (shortcut.launch.kind === "atlasFiles" || (shortcut.launch.kind === "known" && shortcut.launch.known === "explorer")) {
    await openFileExplorer();
    return { ok: true, shortcutId: shortcut.id, message: "Opening Windows File Explorer." };
  }
  if (shortcut.launch.kind === "windowsSettings") {
    const destination = shortcut.launch.target === "ms-settings:display" ? "display" : "apps";
    await nativeHost.request("system.openSettings", { destination });
    return { ok: true, shortcutId: shortcut.id, message: "Opening Windows Settings." };
  }
  if (shortcut.launch.kind === "folder" && shortcut.launch.target) {
    const folderPath = expandEnvironmentPath(shortcut.launch.target, shellRoot);
    await nativeHost.request("files.open", { path: folderPath });
    return { ok: true, shortcutId: shortcut.id, message: `Opening ${shortcut.name}.` };
  }

  const candidates = candidatesForShortcut(shortcut, applications);
  const applicationId = shortcut.targetBinding?.applicationId;
  if (!applicationId) {
    return {
      ok: false,
      shortcutId: shortcut.id,
      message: candidates.length > 0 ? `Choose the exact ${shortcut.name} installation to use.` : `${shortcut.name} was not found. Locate it or refresh the application index.`,
      requiresTargetSelection: true,
      candidates,
      action: "change-target"
    };
  }
  try {
    const result = await nativeHost.request<{ message: string; applicationId: string }>("apps.launch", { applicationId });
    return { ok: true, shortcutId: shortcut.id, applicationId, message: result.message };
  } catch (error) {
    return {
      ok: false,
      shortcutId: shortcut.id,
      applicationId,
      message: `Could not open ${shortcut.name}: ${error instanceof Error ? error.message : String(error)}`,
      action: "change-target"
    };
  }
};
