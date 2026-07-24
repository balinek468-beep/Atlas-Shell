# ATLAS Shell P0 Usability Report

Date: 2026-07-23

## Root Cause

The Background Apps control was not blocked by z-index or pointer events. The feature was incomplete across the application contract: `DockPanelId` and the main-process panel validator did not contain a background panel ID, `ShellRoot` had no background panel route, and there was no preload/native data provider. The fix registers the panel end to end and keeps failures visible through a panel error boundary and an actionable provider error state.

## Implemented Behavior

- A synthetic, dedicated `atlas-shell` system application represents all Shell-owned windows as one taskbar entry. The native tracker continues excluding Electron/helper/native-host windows, preventing duplicates.
- Clicking the Shell entry closes active panels and reveals the desktop. Its context menu provides Show Desktop, Settings, Diagnostics, UI restart, Return to Windows, and the central safe Exit.
- A permanent top-right Shell menu exposes Return to Windows, Restart Shell UI, and Exit independently of native discovery and window tracking.
- Background applications are supplied by an allowlisted native service. It filters critical/system/other-session processes, groups user apps, and never accepts arbitrary PIDs or shell commands from the renderer.
- Safe background close uses `CloseMainWindow` only. No force-termination protocol was added. ATLAS Shell cannot be closed through this provider.
- Temporary Windows tray access restores the native taskbar while Shell stays alive. Returning to ATLAS taskbar is explicit and re-arms recovery.
- The shared icon pipeline is used by discovery, desktop shortcuts, launcher, search, dock, window switcher, background rows, target selection, executable entries in ATLAS Files, and the Shell identity.
- Icon cache keys include application identity, source, icon index, and source modification timestamp. Cached variants are 16, 24, 32, 48, 64, 128, and 256 px.
- Diagnostics exposes rebuild-missing, rebuild-all, open-cache, copy-errors, cache counts, extraction errors, and unresolved identities.
- Renderer panel and icon failures log to `recovery.log`; broken images fall back per item without collapsing their panel.
- The ATLAS icon is used by BrowserWindow, tray, Shell UI, unpacked executable, and portable executable metadata.

## Icon Sources

Implemented in the native host:

- explicit Start Menu shortcut icon location and icon index
- resolved shortcut target
- EXE and DLL icon resources through `PrivateExtractIcons`
- ICO files
- packaged application artwork through `IShellItemImageFactory` and `shell:AppsFolder`
- process executable fallback
- identity cache and neutral renderer monogram fallback

Verified against real detected applications:

- Opera Air: indexed EXE source `opera.exe,0`
- Discord: packaged application artwork, grouped with updater/executable as `family:discord`
- Visual Studio Code: EXE source `Code.exe`
- Notepad: packaged application artwork and real icon on a live tracked window
- Indexed icon-resource syntax: observed and extracted successfully

No real discovered DLL-icon or standalone-ICO application candidate was present in this Windows profile, so those extraction branches compiled but are not claimed as runtime-verified.

Cache location: `C:\Users\balin\AppData\Local\ATLAS Shell\icon-cache`

## Identity Rules

1. Known product-family relationships for Discord, Discord Canary, Opera, Opera Air, Opera GX, VS Code, VS Code Insiders, Spotify, and Steam.
2. AppUserModelID for packaged apps not covered by a known family.
3. Normalized executable path.
4. Normalized launch/shortcut target.
5. Stable normalized display-name fallback.

The UI deduplicates discovered records by `identityKey` while preserving the original application IDs used by saved shortcut bindings.

## Exit And Recovery

Normal Exit and the Shell context-menu Exit call the same `emergencyExit` pipeline as Alt+F1: arm recovery, restore taskbar, disable and persist custom-taskbar mode, hide Shell windows, foreground Windows where possible, log, gracefully stop the native host, then quit Electron. The flag clears only after confirmed restoration.

Ctrl+Alt+Shift+F12 remains registered by the native host and restored the taskbar in testing. In the current Windows session Alt+F1 is reserved by another application, so direct Alt+F1 execution could not be verified. The registration conflict was logged clearly, Diagnostics reported `false`, the existing recovery shortcut remained active, and Shell remained usable.

## Acceptance Results

1. PASS - one `atlas-shell` system entry in development and packaged UI.
2. PASS - clicking it closed the Background panel and returned to desktop.
3. PASS - right-click showed all six safe actions, including central Exit.
4. PASS - normal and desktop safe Exit restored the taskbar.
5. BLOCKED EXTERNALLY - Alt+F1 was reserved in this Windows session; conflict fallback behavior passed.
6. PASS - Ctrl+Alt+Shift+F12 was registered, observed, and restored the taskbar.
7. PASS - permanent top-right Return/Restart/Exit control rendered.
8. PASS - Background Apps button opened the real panel.
9. PASS - an intentionally broken row icon fell back; 61 rows remained rendered.
10. PASS - native smoke detected 51 safe groups; packaged UI rendered 60 rows including Shell state.
11. PASS - critical-process exposure was false; no arbitrary PID or force-kill action exists.
12. PASS - temporary Windows tray showed; explicit return hid it and re-armed ATLAS mode.
13. PASS - shortcut/folder/binding fingerprint remained `9f294336...97066` before and after tests.
14. PASS - Opera Air real indexed executable icon.
15. PASS - Discord real packaged icon and family grouping.
16. PASS - VS Code real executable icon.
17. PASS - running Notepad icon, minimize, activate, and close all passed.
18. PASS - runtime and both packaged executable resources use the ATLAS icon.
19. PASS - renderer monogram fallback did not break the panel.
20. PASS - missing/all cache rebuild left position and binding fingerprint unchanged.
21. PASS - portable executable resource extracted as the ATLAS icon at 32 px.
22. PASS - taskbar visible after every recovery/exit test.
23. PASS - zero Shell Electron/native-host processes after safe exits.

## Commands

- PASS - `npm run typecheck`
- PASS - `npm run lint`
- PASS - `npm run build`
- PASS - `dotnet build native/AtlasShell.WindowsHost/AtlasShell.WindowsHost.csproj -c Release`
- PASS - `npm run test:native`
- PASS - `npm run test:native:integration`
- PASS - `npm run test:native:windows`
- PASS - normal, desktop, tray, fallback, conflict, and portable recovery smoke modes
- PASS - `npm run pack:portable`

Portable artifact: `dist\ATLAS Shell-0.1.0-portable.exe` (117,712,759 bytes)

## Tray Limitation

Reliable third-party tray-icon enumeration is still unavailable and is not faked. Rows report `Tray status unavailable`; the explicit native-taskbar fallback is the supported access path.

## Modified Files

Application and native host:

- `package.json`
- `native/AtlasShell.WindowsHost/HostRuntime.cs`
- `native/AtlasShell.WindowsHost/Protocol/Contracts.cs`
- `native/AtlasShell.WindowsHost/Services/ApplicationDiscoveryService.cs`
- `native/AtlasShell.WindowsHost/Services/ApplicationIdentityResolver.cs`
- `native/AtlasShell.WindowsHost/Services/BackgroundApplicationService.cs`
- `native/AtlasShell.WindowsHost/Services/FileManagerService.cs`
- `native/AtlasShell.WindowsHost/Services/IconCacheService.cs`
- `native/AtlasShell.WindowsHost/Services/WindowManagementService.cs`
- `src/main/main.ts`
- `src/main/services/taskbarService.ts`
- `src/preload/preload.ts`
- `src/types/shell.ts`

Renderer:

- `src/renderer/ShellRoot.tsx`
- `src/renderer/stores/shellStore.ts`
- `src/renderer/styles/shell.css`
- `src/renderer/services/applications.ts`
- `src/renderer/components/applications/ApplicationIcon.tsx`
- `src/renderer/components/errors/PanelErrorBoundary.tsx`
- `src/renderer/components/menus/ContextMenu.tsx`
- `src/renderer/features/background/BackgroundAppsPanel.tsx`
- `src/renderer/features/desktop/Desktop.tsx`
- `src/renderer/features/desktop/DesktopShortcut.tsx`
- `src/renderer/features/desktop/TopStatusStrip.tsx`
- `src/renderer/features/dock/Dock.tsx`
- `src/renderer/features/files/FileManagerRoot.tsx`
- `src/renderer/features/launcher/ApplicationTargetDialog.tsx`
- `src/renderer/features/launcher/LauncherPanel.tsx`
- `src/renderer/features/notifications/NotificationCenter.tsx`
- `src/renderer/features/search/SearchPanel.tsx`
- `src/renderer/features/settings/SettingsPanel.tsx`
- `src/renderer/features/windows/WindowSwitcher.tsx`

Assets and verification:

- `assets/atlas-shell.ico`
- `assets/atlas-shell-icon.png`
- `assets/icon-sizes/atlas-shell-16.png`
- `assets/icon-sizes/atlas-shell-24.png`
- `assets/icon-sizes/atlas-shell-32.png`
- `assets/icon-sizes/atlas-shell-48.png`
- `assets/icon-sizes/atlas-shell-64.png`
- `assets/icon-sizes/atlas-shell-128.png`
- `assets/icon-sizes/atlas-shell-256.png`
- `scripts/build-shell-icon.ps1`
- `scripts/electron-cdp.mjs`
- `scripts/native-smoke.mjs`
- `scripts/recovery-smoke.ps1`
- `P0-USABILITY-REPORT.md`

Generated build output was refreshed under `out/`, `native/publish/`, and `dist/`. Verification artifacts created under `screenshots/` are `p0-background-panel-2.png`, `ico-load-test.png`, `portable-icon-extracted.png`, `unpacked-icon-extracted.png`, `portable-icon-extracted-v2.png`, and `unpacked-icon-extracted-v2.png`; the `v2` files are the successful final package check.
