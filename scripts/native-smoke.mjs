import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const executable = process.env.ATLAS_NATIVE_HOST_PATH
  ? path.resolve(process.env.ATLAS_NATIVE_HOST_PATH)
  : path.join(root, "native", "AtlasShell.WindowsHost", "bin", "Debug", "net10.0-windows", "AtlasShell.WindowsHost.exe");
const pipeName = `atlas-shell-smoke-${process.pid}`;
const pipePath = `\\\\.\\pipe\\${pipeName}`;
const child = spawn(executable, ["--pipe-name", pipeName, "--parent-pid", String(process.pid)], {
  windowsHide: true,
  stdio: ["ignore", "pipe", "pipe"]
});

let socket;
let buffer = "";
let sequence = 0;
const pending = new Map();
const integrationMode = process.argv.includes("--integration");
const windowMode = process.argv.includes("--windows");
let taskbarTouched = false;
let testRoot = null;
let terminationHelper = null;

const connect = async () => {
  for (let attempt = 0; attempt < 50; attempt++) {
    try {
      socket = await new Promise((resolve, reject) => {
        const candidate = net.createConnection(pipePath);
        candidate.once("connect", () => resolve(candidate));
        candidate.once("error", reject);
      });
      socket.setEncoding("utf8");
      socket.on("data", onData);
      return;
    } catch {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  throw new Error("Native host pipe did not become available.");
};

const onData = chunk => {
  buffer += chunk;
  while (true) {
    const newline = buffer.indexOf("\n");
    if (newline < 0) return;
    const line = buffer.slice(0, newline).trim();
    buffer = buffer.slice(newline + 1);
    if (!line) continue;
    const message = JSON.parse(line);
    if (!message.id) continue;
    const request = pending.get(message.id);
    if (!request) continue;
    pending.delete(message.id);
    clearTimeout(request.timeout);
    if (message.ok) request.resolve(message.result);
    else request.reject(new Error(message.error || "Native request failed."));
  }
};

const request = (command, payload = {}, timeoutMs = 120000) => new Promise((resolve, reject) => {
  const id = `smoke-${++sequence}`;
  const timeout = setTimeout(() => {
    pending.delete(id);
    reject(new Error(`Timed out: ${command}`));
  }, timeoutMs);
  pending.set(id, { resolve, reject, timeout });
  socket.write(`${JSON.stringify({ id, command, payload })}\n`);
});

try {
  await connect();
  const startedAt = Date.now();
  const applications = await request("apps.discover");
  const windows = await request("windows.list");
  await request("system.snapshot");
  await new Promise(resolve => setTimeout(resolve, 250));
  const system = await request("system.snapshot");
  const home = await request("files.home");
  const drives = await request("files.drives");
  const homeItems = await request("files.list", { path: home.homePath, includeHidden: false });
  const status = await request("host.status");
  const background = await request("background.list");
  const iconStatus = await request("icons.status");
  const identities = await request("identity.diagnostics");
  let integration = null;
  let windowIntegration = null;

  if (integrationMode) {
    testRoot = path.join(os.tmpdir(), `atlas-shell-smoke-${process.pid}`);
    await mkdir(testRoot, { recursive: true });
    const source = path.join(testRoot, "source.txt");
    const childFolder = path.join(testRoot, "Managed Folder");
    await writeFile(source, "ATLAS Shell native file operation smoke test.\n", "utf8");
    await request("files.createFolder", { parentPath: testRoot, name: "Managed Folder" });
    await request("files.copy", { source, destination: childFolder });
    const copied = path.join(childFolder, "source.txt");
    await request("files.rename", { source: copied, destination: "renamed.txt" });
    const renamed = path.join(childFolder, "renamed.txt");
    const duplicated = await request("files.duplicate", { path: renamed });
    await request("files.move", { source: duplicated.path, destination: testRoot });
    const movedDuplicate = path.join(testRoot, path.basename(duplicated.path));
    await request("files.delete", { paths: [movedDuplicate], permanent: true });
    const recycleTarget = path.join(testRoot, "Recycle Target");
    await mkdir(recycleTarget);
    await request("files.delete", { paths: [recycleTarget], permanent: false });
    const managedItems = await request("files.list", { path: childFolder, includeHidden: false });
    const defaultAudioDevice = system.audioDevices.find(device => device.isDefault);
    if (defaultAudioDevice) await request("system.setAudioDevice", { deviceId: defaultAudioDevice.id });
    await request("system.setVolume", { volume: system.volume });
    await request("system.setMute", { muted: system.muted });

    const helperPath = path.join(testRoot, "atlas-smoke-helper.exe");
    await copyFile(process.env.ComSpec || "C:\\Windows\\System32\\cmd.exe", helperPath);
    console.error("[smoke] starting controlled termination helper");
    terminationHelper = spawn(helperPath, ["/d", "/c", "ping.exe -n 60 127.0.0.1 > nul"], { windowsHide: true, stdio: "ignore" });
    let helperRecord = null;
    for (let attempt = 0; attempt < 30 && !helperRecord; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 150));
      const currentBackground = await request("background.list");
      helperRecord = currentBackground.applications.find(app => app.executablePath?.toLowerCase() === helperPath.toLowerCase());
    }
    if (!helperRecord?.canTerminate || helperRecord.protected) throw new Error("Controlled termination helper was not safely actionable.");
    console.error(`[smoke] helper captured as ${helperRecord.id}`);
    const terminationResult = await request("background.action", { applicationId: helperRecord.id, action: "endTask" });
    console.error(`[smoke] termination returned ${JSON.stringify(terminationResult)}`);
    const helperExited = await new Promise(resolve => {
      if (terminationHelper.exitCode !== null) { resolve(true); return; }
      const timeout = setTimeout(() => resolve(false), 3000);
      terminationHelper.once("exit", () => { clearTimeout(timeout); resolve(true); });
    });
    terminationHelper = null;

    taskbarTouched = true;
    await request("taskbar.set", { hide: true });
    const hiddenState = await request("host.status");
    await request("taskbar.restore");
    taskbarTouched = false;
    const restoredState = await request("host.status");
    integration = {
      managedFileOperations: managedItems.map(item => item.name),
      audioControlRoundTrip: true,
      defaultAudioDeviceValidated: Boolean(defaultAudioDevice),
      guardedEndTask: helperExited && terminationResult.ended === 1,
      recycleTargetRemoved: !existsSync(recycleTarget),
      taskbarHiddenObserved: hiddenState.taskbarHidden,
      taskbarRestoredObserved: !restoredState.taskbarHidden
    };
  }

  if (windowMode) {
    const notepadApplication = applications.find(app => /^(Notepad|Notatnik)$/i.test(app.displayName))
      ?? applications.find(app => /notepad\.exe$/i.test(app.executablePath ?? ""));
    if (!notepadApplication) throw new Error("Notepad was not found in the discovered application index.");
    await request("apps.launch", { applicationId: notepadApplication.id });
    let tracked = null;
    for (let attempt = 0; attempt < 30 && !tracked; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 200));
      const currentWindows = await request("windows.list");
      tracked = currentWindows.find(item => item.applicationId === notepadApplication.id || /notepad\.exe$/i.test(item.executablePath ?? "") || /^(Notepad|Notatnik)$/i.test(item.applicationName));
    }
    if (!tracked) throw new Error("Notepad did not appear in the tracked window index.");
    await request("windows.action", { handle: tracked.handle, action: "minimize" });
    await new Promise(resolve => setTimeout(resolve, 350));
    const minimized = (await request("windows.list")).find(item => item.handle === tracked.handle)?.minimized === true;
    await request("windows.action", { handle: tracked.handle, action: "activate" });
    await new Promise(resolve => setTimeout(resolve, 350));
    const activated = (await request("windows.list")).find(item => item.handle === tracked.handle)?.foreground === true;
    await request("windows.action", { handle: tracked.handle, action: "close" });
    await new Promise(resolve => setTimeout(resolve, 500));
    const closed = !(await request("windows.list")).some(item => item.handle === tracked.handle);
    windowIntegration = { application: tracked.applicationName, iconExtracted: tracked.iconDataUrl?.startsWith("data:image/png;base64,") === true, minimized, activated, closed };
  }

  const iconFor = matcher => applications.find(app => matcher.test(`${app.displayName}|${app.executablePath ?? ""}`) && app.iconDataUrl?.startsWith("data:image/png;base64,"));
  const testedIcons = {
    opera: Boolean(iconFor(/(^|[|\\])opera(?: gx)?(?:$|[|\\.])/i)),
    discord: Boolean(iconFor(/discord/i)),
    visualStudioCode: Boolean(iconFor(/visual studio code|[|\\]code\.exe/i)),
    notepad: Boolean(iconFor(/notepad|notatnik/i))
  };
  const testedIconDetails = Object.fromEntries(Object.entries({
    opera: iconFor(/(^|[|\\])opera(?: gx)?(?:$|[|\\.])/i),
    discord: iconFor(/discord/i),
    visualStudioCode: iconFor(/visual studio code|[|\\]code\.exe/i),
    notepad: iconFor(/notepad|notatnik/i)
  }).map(([name, app]) => [name, app ? { displayName: app.displayName, identityKey: app.identityKey, iconSource: app.iconSource, targetType: app.targetType } : null]));
  const testedIconSources = {
    executable: applications.some(app => /\.exe(?:,\s*-?\d+)?$/i.test(app.iconSource ?? "") && app.iconDataUrl),
    dllResource: applications.some(app => /\.dll(?:,\s*-?\d+)?$/i.test(app.iconSource ?? "") && app.iconDataUrl),
    ico: applications.some(app => /\.ico(?:,\s*-?\d+)?$/i.test(app.iconSource ?? "") && app.iconDataUrl),
    indexedResource: applications.some(app => /,\s*-?\d+$/i.test(app.iconSource ?? "") && app.iconDataUrl),
    packagedApplication: applications.some(app => app.targetType === "packaged" && app.iconDataUrl)
  };

  await new Promise((resolve, reject) => process.stdout.write(`${JSON.stringify({
    ok: true,
    elapsedMs: Date.now() - startedAt,
    applications: applications.length,
    operaCandidates: applications.filter(app => /^Opera(?: GX)?(?:$|\s)/i.test(app.displayName)).length,
    trackedWindows: windows.length,
    volumePercent: Math.round(system.volume * 100),
    muted: system.muted,
    audioDevices: system.audioDevices.length,
    network: system.networkStatus,
    cpuPercent: system.cpuPercent,
    memoryUsedBytes: system.memoryUsedBytes,
    memoryTotalBytes: system.memoryTotalBytes,
    systemDriveAvailableBytes: system.systemDriveAvailableBytes,
    processCount: system.processCount,
    uptimeSeconds: system.uptimeSeconds,
    home: home.homePath,
    drives: drives.length,
    homeItems: homeItems.length,
    hostVersion: status.version,
    pipeSecurity: status.pipeSecurity,
    globalShortcuts: status.globalShortcuts,
    taskbarHidden: status.taskbarHidden,
    backgroundApplications: background.applications.length,
    criticalProcessExposed: background.applications.some(app => /^(csrss|lsass|services|smss|svchost|winlogon)$/i.test(app.displayName)),
    protectedProcessTerminable: background.applications.some(app => app.protected && app.canTerminate),
    terminableUserApplications: background.applications.filter(app => app.canTerminate && !app.protected).length,
    trayEnumerationAvailable: background.trayEnumerationAvailable,
    iconCachePath: iconStatus.cachePath,
    cachedIconVariants: iconStatus.cachedVariantCount,
    iconExtractionErrors: iconStatus.extractionErrorCount,
    testedIcons,
    testedIconDetails,
    testedIconSources,
    unresolvedIdentities: identities.unresolvedIdentities.length,
    integration,
    windowIntegration
  }, null, 2)}\n`, error => error ? reject(error) : resolve()));
} finally {
  if (taskbarTouched) await request("taskbar.restore", {}, 5000).catch(() => undefined);
  if (terminationHelper && terminationHelper.exitCode === null) terminationHelper.kill();
  await request("host.shutdown", {}, 5000).catch(() => undefined);
  socket?.destroy();
  if (testRoot) {
    const resolvedTemp = `${path.resolve(os.tmpdir())}${path.sep}`.toLowerCase();
    const resolvedTestRoot = path.resolve(testRoot).toLowerCase();
    if (resolvedTestRoot.startsWith(resolvedTemp)) await rm(testRoot, { recursive: true, force: true });
  }
  setTimeout(() => {
    if (!child.killed) child.kill();
  }, 1500).unref();
}
