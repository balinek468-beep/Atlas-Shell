param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("normal", "desktop", "portable", "fallback", "conflict", "tray")]
  [string]$Mode,
  [string]$PortablePath = ""
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public static class AtlasRecoveryTestNative
{
    private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr parameter);

    [DllImport("user32.dll")] private static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string className, string windowName);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr parameter);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
    [DllImport("user32.dll")] private static extern bool UnregisterHotKey(IntPtr hwnd, int id);

    private const uint KeyUp = 2;
    private const uint Close = 0x0010;

    public static void SendAltF1()
    {
        keybd_event(0x12, 0, 0, UIntPtr.Zero);
        keybd_event(0x70, 0, 0, UIntPtr.Zero);
        keybd_event(0x70, 0, KeyUp, UIntPtr.Zero);
        keybd_event(0x12, 0, KeyUp, UIntPtr.Zero);
    }

    public static void SendRecoveryShortcut()
    {
        keybd_event(0x11, 0, 0, UIntPtr.Zero);
        keybd_event(0x12, 0, 0, UIntPtr.Zero);
        keybd_event(0x10, 0, 0, UIntPtr.Zero);
        keybd_event(0x7B, 0, 0, UIntPtr.Zero);
        keybd_event(0x7B, 0, KeyUp, UIntPtr.Zero);
        keybd_event(0x10, 0, KeyUp, UIntPtr.Zero);
        keybd_event(0x12, 0, KeyUp, UIntPtr.Zero);
        keybd_event(0x11, 0, KeyUp, UIntPtr.Zero);
    }

    public static int CloseTopLevelWindows(uint processId)
    {
        var windows = new List<IntPtr>();
        EnumWindows((hwnd, parameter) =>
        {
            uint owner;
            GetWindowThreadProcessId(hwnd, out owner);
            if (owner == processId) windows.Add(hwnd);
            return true;
        }, IntPtr.Zero);
        foreach (var hwnd in windows) PostMessage(hwnd, Close, IntPtr.Zero, IntPtr.Zero);
        return windows.Count;
    }

    public static bool CanReserveAltF1()
    {
        var registered = RegisterHotKey(IntPtr.Zero, 7791, 0x0001, 0x70);
        if (registered) UnregisterHotKey(IntPtr.Zero, 7791);
        return registered;
    }
}
'@

$root = Split-Path -Parent $PSScriptRoot
$electronPath = Join-Path $root "node_modules\electron\dist\electron.exe"
$userData = Join-Path $env:APPDATA "ATLAS Shell"
$statePath = Join-Path $userData "shell-state-v1.json"
$recoveryLog = Join-Path $userData "recovery.log"
$recoveryFlag = Join-Path $userData "taskbar-recovery.json"
$testDirectory = Join-Path $env:TEMP "atlas-shell-recovery-tests"
New-Item -ItemType Directory -Force -Path $testDirectory | Out-Null

function Get-RecoveryLineCount {
  if (-not (Test-Path -LiteralPath $recoveryLog)) { return 0 }
  return @(Get-Content -LiteralPath $recoveryLog).Count
}

function Get-LastRecoveryLine {
  if (-not (Test-Path -LiteralPath $recoveryLog)) { return $null }
  return [string](Get-Content -LiteralPath $recoveryLog | Select-Object -Last 1)
}

function Test-TaskbarVisible {
  $handle = [AtlasRecoveryTestNative]::FindWindow("Shell_TrayWnd", $null)
  return $handle -ne [IntPtr]::Zero -and [AtlasRecoveryTestNative]::IsWindowVisible($handle)
}

function Wait-Until([scriptblock]$Condition, [int]$TimeoutSeconds = 30) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (& $Condition) { return $true }
    Start-Sleep -Milliseconds 200
  }
  return $false
}

function Get-DevProcesses {
  return @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq "electron.exe" -and $_.ExecutablePath -eq $electronPath })
}

function Get-PackagedProcesses {
  return @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq "ATLAS Shell.exe" })
}

function Get-NativeHosts {
  return @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq "AtlasShell.WindowsHost.exe" })
}

function Enable-CustomTaskbarPreference {
  if (-not (Test-Path -LiteralPath $statePath)) { throw "Shell state is missing: $statePath" }
  $state = Get-Content -Raw -LiteralPath $statePath | ConvertFrom-Json
  $state.settings.hideWindowsTaskbar = $true
  [IO.File]::WriteAllText($statePath, ($state | ConvertTo-Json -Depth 30) + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
}

function Start-ShortcutBlocker {
  if (-not [AtlasRecoveryTestNative]::CanReserveAltF1()) { return $null }
  $readyPath = Join-Path $testDirectory "alt-f1-blocker.ready"
  Remove-Item -LiteralPath $readyPath -Force -ErrorAction SilentlyContinue
  $blockerSource = @"
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class HotkeyBlocker {
  [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint key);
  [DllImport("user32.dll")] public static extern bool UnregisterHotKey(IntPtr hwnd, int id);
}
'@
if (-not [HotkeyBlocker]::RegisterHotKey([IntPtr]::Zero, 7788, 0x0001, 0x70)) { exit 2 }
[IO.File]::WriteAllText('$($readyPath.Replace("'", "''"))', 'ready')
try { Start-Sleep -Seconds 90 } finally { [HotkeyBlocker]::UnregisterHotKey([IntPtr]::Zero, 7788) | Out-Null }
"@
  $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($blockerSource))
  $process = Start-Process -FilePath "powershell.exe" -ArgumentList "-NoProfile", "-WindowStyle", "Hidden", "-EncodedCommand", $encoded -WindowStyle Hidden -PassThru
  if (-not (Wait-Until { Test-Path -LiteralPath $readyPath } 10)) { throw "The Alt+F1 blocker did not start." }
  return $process
}

function Start-ShellProcess([string]$TestMode, [string]$Stdout, [string]$Stderr, [int]$DebugPort) {
  Remove-Item -LiteralPath $Stdout, $Stderr -Force -ErrorAction SilentlyContinue
  if ($TestMode -eq "desktop" -or $TestMode -eq "fallback" -or $TestMode -eq "portable" -or $TestMode -eq "tray") {
    Enable-CustomTaskbarPreference
  }
  if ($TestMode -eq "desktop" -or $TestMode -eq "fallback" -or $TestMode -eq "tray") { $env:ATLAS_SHELL_DESKTOP = "1" }
  else { Remove-Item Env:ATLAS_SHELL_DESKTOP -ErrorAction SilentlyContinue }
  try {
    if ($TestMode -eq "portable") {
      if (-not $PortablePath) { throw "PortablePath is required for portable mode." }
      return Start-Process -FilePath $PortablePath -ArgumentList "--remote-debugging-port=$DebugPort" -WorkingDirectory (Split-Path -Parent $PortablePath) -WindowStyle Hidden -RedirectStandardOutput $Stdout -RedirectStandardError $Stderr -PassThru
    }
    return Start-Process -FilePath $electronPath -ArgumentList "--remote-debugging-port=$DebugPort", "." -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardOutput $Stdout -RedirectStandardError $Stderr -PassThru
  } finally {
    Remove-Item Env:ATLAS_SHELL_DESKTOP -ErrorAction SilentlyContinue
  }
}

$stdout = Join-Path $testDirectory "$Mode.stdout.log"
$stderr = Join-Path $testDirectory "$Mode.stderr.log"
$blocker = $null
$process = $null
$lineCount = Get-RecoveryLineCount
$shortcutRegistered = $false
$shortcutConflictLogged = $false
$fallbackObserved = $false
$fallbackTaskbarRestored = $false
$taskbarHiddenBeforeExit = $false
$shellRunningAfterConflict = $false
$coordinatorFallbackUsed = $false
$diagnostics = $null
$debugPort = 9470 + [array]::IndexOf(@("normal", "desktop", "portable", "fallback", "conflict", "tray"), $Mode)
$temporaryTrayShown = $false
$atlasTaskbarReturned = $false
$temporaryTrayState = $null
$returnedTaskbarState = $null
$uiP0 = $null

try {
  if ($Mode -eq "conflict") { $blocker = Start-ShortcutBlocker }
  $process = Start-ShellProcess $Mode $stdout $stderr $debugPort

  if ($Mode -eq "portable") {
    if (-not (Wait-Until { @(Get-PackagedProcesses).Count -gt 0 -and @(Get-NativeHosts).Count -gt 0 } 60)) {
      throw "The packaged shell did not become ready."
    }
    Start-Sleep -Seconds 3
  }
  if (-not (Wait-Until { try { $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 -Uri "http://127.0.0.1:$debugPort/json/list"; $true } catch { $false } } 45)) {
    throw "Electron remote diagnostics did not become ready."
  }
  $diagnostics = (& node --experimental-websocket (Join-Path $PSScriptRoot "electron-cdp.mjs") $debugPort diagnostics) | ConvertFrom-Json
  if ($Mode -eq "portable") {
    $uiP0 = (& node --experimental-websocket (Join-Path $PSScriptRoot "electron-cdp.mjs") $debugPort ui-p0) | ConvertFrom-Json
  }
  $shortcutRegistered = $diagnostics.altF1ShortcutRegistered -eq $true
  $shortcutConflictLogged = ((Test-Path $stderr) -and (Get-Content -Raw $stderr) -match "Alt\+F1 could not be registered") -or
    ((Test-Path $recoveryLog) -and (Get-Content -Raw $recoveryLog) -match "Alt\+F1 could not be registered")
  if (-not $shortcutRegistered -and -not $shortcutConflictLogged) { throw "Alt+F1 was unavailable without the required conflict log." }

  if ($Mode -eq "desktop" -or $Mode -eq "fallback" -or $Mode -eq "portable" -or $Mode -eq "tray") {
    $taskbarHiddenBeforeExit = Wait-Until { -not (Test-TaskbarVisible) } 30
    if (-not $taskbarHiddenBeforeExit) { throw "Custom taskbar mode did not hide the Windows taskbar." }
  } else {
    Start-Sleep -Seconds 4
  }

  if ($Mode -eq "tray") {
    & node --experimental-websocket (Join-Path $PSScriptRoot "electron-cdp.mjs") $debugPort show-tray | Out-Null
    $temporaryTrayShown = Wait-Until { Test-TaskbarVisible } 15
    $temporaryTrayState = (& node --experimental-websocket (Join-Path $PSScriptRoot "electron-cdp.mjs") $debugPort taskbar-state) | ConvertFrom-Json
    & node --experimental-websocket (Join-Path $PSScriptRoot "electron-cdp.mjs") $debugPort return-taskbar | Out-Null
    $atlasTaskbarReturned = Wait-Until { -not (Test-TaskbarVisible) } 15
    $returnedTaskbarState = (& node --experimental-websocket (Join-Path $PSScriptRoot "electron-cdp.mjs") $debugPort taskbar-state) | ConvertFrom-Json
    $coordinatorFallbackUsed = $true
    & node --experimental-websocket (Join-Path $PSScriptRoot "electron-cdp.mjs") $debugPort exit | Out-Null
  } elseif ($Mode -eq "fallback" -or $Mode -eq "conflict") {
    [AtlasRecoveryTestNative]::SendRecoveryShortcut()
    $fallbackObserved = Wait-Until { (Get-RecoveryLineCount) -gt $lineCount -and (Get-LastRecoveryLine) -match "native_global_shortcut" } 15
    if (-not $fallbackObserved) { throw "Ctrl+Alt+Shift+F12 recovery was not observed." }
    $fallbackTaskbarRestored = Test-TaskbarVisible
    $lineCount = Get-RecoveryLineCount
    $shellRunningAfterConflict = if ($Mode -eq "conflict") { @(Get-DevProcesses).Count -gt 0 } else { $false }
    if ($Mode -eq "fallback" -and $shortcutRegistered) {
      [AtlasRecoveryTestNative]::SendAltF1()
    } else {
      $coordinatorFallbackUsed = $true
      & node --experimental-websocket (Join-Path $PSScriptRoot "electron-cdp.mjs") $debugPort exit | Out-Null
    }
  } else {
    if ($shortcutRegistered) {
      [AtlasRecoveryTestNative]::SendAltF1()
    } else {
      $coordinatorFallbackUsed = $true
      & node --experimental-websocket (Join-Path $PSScriptRoot "electron-cdp.mjs") $debugPort exit | Out-Null
    }
  }

  $processesStopped = Wait-Until {
    $shellCount = if ($Mode -eq "portable") { @(Get-PackagedProcesses).Count } else { @(Get-DevProcesses).Count }
    $bootstrapStopped = $Mode -ne "portable" -or $process.HasExited
    return $shellCount -eq 0 -and @(Get-NativeHosts).Count -eq 0 -and $bootstrapStopped
  } 35
  Start-Sleep -Seconds 1
  $stdoutText = if (Test-Path $stdout) { Get-Content -Raw $stdout } else { "" }
  $stderrText = if (Test-Path $stderr) { Get-Content -Raw $stderr } else { "" }
  if ($null -eq $stdoutText) { $stdoutText = "" }
  if ($null -eq $stderrText) { $stderrText = "" }

  [pscustomobject]@{
    test = $Mode
    shortcutRegistered = $shortcutRegistered
    shortcutConflictLogged = $shortcutConflictLogged
    coordinatorFallbackUsed = $coordinatorFallbackUsed
    diagnosticsExistingRecoveryShortcutRegistered = $diagnostics.existingRecoveryShortcutRegistered
    existingRecoveryShortcutObserved = $fallbackObserved
    existingRecoveryShortcutRestoredTaskbar = $fallbackTaskbarRestored
    shellRemainedUsableAfterConflict = $shellRunningAfterConflict
    taskbarHiddenBeforeExit = $taskbarHiddenBeforeExit
    processesStopped = $processesStopped
    electronProcessesRemaining = if ($Mode -eq "portable") { @(Get-PackagedProcesses).Count } else { @(Get-DevProcesses).Count }
    nativeHostsRemaining = @(Get-NativeHosts).Count
    temporaryWindowsTrayShown = $temporaryTrayShown
    temporaryTrayState = $temporaryTrayState
    atlasTaskbarReturned = $atlasTaskbarReturned
    returnedTaskbarState = $returnedTaskbarState
    uiP0 = $uiP0
    portableBootstrapExited = if ($Mode -eq "portable") { $process.HasExited } else { $null }
    recoveryFlagExists = Test-Path -LiteralPath $recoveryFlag
    taskbarVisible = Test-TaskbarVisible
    lastRecoveryLog = Get-LastRecoveryLine
    stdout = $stdoutText.Trim()
    stderr = $stderrText.Trim()
  } | ConvertTo-Json -Depth 5
} catch {
  Write-Error "$($_.InvocationInfo.PositionMessage) $($_.Exception.Message)"
  throw
} finally {
  if ($blocker -and -not $blocker.HasExited) { Stop-Process -Id $blocker.Id -Force -ErrorAction SilentlyContinue }
}
