using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using AtlasShell.WindowsHost.Protocol;

namespace AtlasShell.WindowsHost.Services;

public sealed class WindowManagementService : IDisposable
{
    private const uint EVENT_MIN = 0x00000001;
    private const uint EVENT_MAX = 0x8005;
    private const uint WINEVENT_OUTOFCONTEXT = 0;
    private const int GWL_EXSTYLE = -20;
    private const long WS_EX_TOOLWINDOW = 0x00000080L;
    private const int SW_MINIMIZE = 6;
    private const int SW_RESTORE = 9;
    private const int SW_MAXIMIZE = 3;
    private const uint WM_CLOSE = 0x0010;
    private const uint MONITOR_DEFAULTTONEAREST = 2;
    private const uint SWP_NOSIZE = 0x0001;
    private const uint SWP_NOMOVE = 0x0002;
    private const uint SWP_SHOWWINDOW = 0x0040;
    private const byte VK_MENU = 0x12;
    private const uint KEYEVENTF_KEYUP = 0x0002;

    private readonly ApplicationDiscoveryService applications;
    private readonly IconCacheService icons;
    private readonly HashSet<int> excludedProcessIds;
    private readonly HashSet<string> unresolvedIdentities = new(StringComparer.OrdinalIgnoreCase);
    private readonly object sync = new();
    private readonly WinEventDelegate winEventDelegate;
    private readonly System.Threading.Timer reconciliationTimer;
    private readonly System.Threading.Timer debounceTimer;
    private IntPtr hook;
    private IReadOnlyList<NativeWindowRecord> windows = Array.Empty<NativeWindowRecord>();
    private string lastFingerprint = string.Empty;
    private bool disposed;

    public event Action<IReadOnlyList<NativeWindowRecord>>? Changed;

    public WindowManagementService(ApplicationDiscoveryService applications, IconCacheService icons, params int[] excludedProcessIds)
    {
        this.applications = applications;
        this.icons = icons;
        this.excludedProcessIds = new HashSet<int>(excludedProcessIds.Where(id => id > 0)) { Environment.ProcessId };
        winEventDelegate = OnWinEvent;
        debounceTimer = new System.Threading.Timer(_ => Reconcile(), null, Timeout.Infinite, Timeout.Infinite);
        reconciliationTimer = new System.Threading.Timer(_ => Reconcile(), null, Timeout.Infinite, Timeout.Infinite);
    }

    public IReadOnlyList<NativeWindowRecord> Windows
    {
        get { lock (sync) return windows; }
    }

    public IReadOnlyList<string> UnresolvedIdentities
    {
        get { lock (sync) return unresolvedIdentities.OrderBy(value => value, StringComparer.OrdinalIgnoreCase).ToArray(); }
    }

    public void Start()
    {
        hook = SetWinEventHook(EVENT_MIN, EVENT_MAX, IntPtr.Zero, winEventDelegate, 0, 0, WINEVENT_OUTOFCONTEXT);
        reconciliationTimer.Change(TimeSpan.FromSeconds(3), TimeSpan.FromSeconds(3));
        Reconcile();
    }

    public void Refresh() => Reconcile();

    public object Perform(string handleText, string action)
    {
        var hwnd = ParseHandle(handleText);
        var tracked = CaptureWindows().Any(window => window.Handle == handleText);
        if (!tracked || !IsWindow(hwnd)) throw new InvalidOperationException("The selected window is no longer available.");

        var ok = action switch
        {
            "activate" => ActivateWindow(hwnd),
            "minimize" => ShowWindowAsync(hwnd, SW_MINIMIZE),
            "maximize" => ShowWindowAsync(hwnd, SW_MAXIMIZE),
            "restore" => ShowWindowAsync(hwnd, SW_RESTORE),
            "close" => PostMessage(hwnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero),
            _ => throw new ArgumentException("Unsupported window action.")
        };

        if (!ok) throw new InvalidOperationException($"Windows rejected the {action} request for this window.");
        ScheduleReconcile();
        return new { message = action == "close" ? "Close requested." : $"Window {action} requested.", handle = handleText, action };
    }

    private void OnWinEvent(IntPtr hookHandle, uint eventType, IntPtr hwnd, int objectId, int childId, uint threadId, uint eventTime)
    {
        if (hwnd != IntPtr.Zero) ScheduleReconcile();
    }

    private void ScheduleReconcile() => debounceTimer.Change(120, Timeout.Infinite);

    private void Reconcile()
    {
        if (disposed) return;
        try
        {
            var next = CaptureWindows();
            var fingerprint = string.Join('|', next.Select(window =>
                $"{window.Handle}:{window.Title}:{window.Minimized}:{window.Foreground}:{window.Visible}"));
            lock (sync)
            {
                windows = next;
                if (fingerprint == lastFingerprint) return;
                lastFingerprint = fingerprint;
            }
            Changed?.Invoke(next);
        }
        catch
        {
            // A process can disappear while its metadata is being read; the next reconciliation recovers it.
        }
    }

    private IReadOnlyList<NativeWindowRecord> CaptureWindows()
    {
        var result = new List<NativeWindowRecord>();
        var currentUnresolved = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var foreground = GetForegroundWindow();
        EnumWindows((hwnd, _) =>
        {
            try
            {
                if (!IsWindowVisible(hwnd) || hwnd == IntPtr.Zero) return true;
                var titleLength = GetWindowTextLength(hwnd);
                if (titleLength <= 0) return true;
                var style = GetWindowLongPtr(hwnd, GWL_EXSTYLE).ToInt64();
                if ((style & WS_EX_TOOLWINDOW) != 0) return true;
                if (!GetWindowRect(hwnd, out var rect) || rect.Right - rect.Left < 2 || rect.Bottom - rect.Top < 2) return true;
                GetWindowThreadProcessId(hwnd, out var processIdRaw);
                var processId = checked((int)processIdRaw);
                if (excludedProcessIds.Contains(processId)) return true;

                var className = ReadClassName(hwnd);
                if (className is "Shell_TrayWnd" or "Shell_SecondaryTrayWnd" or "Progman" or "WorkerW" or "ApplicationFrameInputSinkWindow") return true;

                var title = ReadWindowText(hwnd, titleLength);
                if (string.IsNullOrWhiteSpace(title)) return true;
                string? executablePath = null;
                string applicationName = title;
                try
                {
                    using var process = Process.GetProcessById(processId);
                    executablePath = process.MainModule?.FileName;
                    applicationName = process.MainModule?.FileVersionInfo.FileDescription ?? process.ProcessName;
                    if (string.IsNullOrWhiteSpace(applicationName)) applicationName = process.ProcessName;
                }
                catch { }

                var app = applications.MatchExecutable(executablePath);
                if (app is null && (className == "ApplicationFrameWindow" || string.Equals(Path.GetFileName(executablePath), "ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase)))
                    app = applications.MatchPackagedWindowTitle(title);
                var identityKey = app?.IdentityKey ?? ApplicationIdentityResolver.Resolve(null, executablePath, executablePath, applicationName);
                if (app is null)
                {
                    currentUnresolved.Add($"{applicationName} | {executablePath ?? "path unavailable"}");
                }
                var monitor = ReadMonitor(hwnd);
                result.Add(new NativeWindowRecord(
                    $"0x{hwnd.ToInt64():X}",
                    processId,
                    executablePath,
                    title,
                    app?.DisplayName ?? applicationName,
                    app?.Id,
                    identityKey,
                    app?.IconDataUrl ?? icons.GetIconDataUrl(identityKey, executablePath, null, 64),
                    IsIconic(hwnd),
                    hwnd == foreground,
                    monitor,
                    true));
            }
            catch { }
            return true;
        }, IntPtr.Zero);

        lock (sync)
        {
            unresolvedIdentities.Clear();
            unresolvedIdentities.UnionWith(currentUnresolved);
        }

        return result
            .OrderByDescending(window => window.Foreground)
            .ThenBy(window => window.ApplicationName, StringComparer.CurrentCultureIgnoreCase)
            .ThenBy(window => window.Title, StringComparer.CurrentCultureIgnoreCase)
            .ToArray();
    }

    private static bool ActivateWindow(IntPtr hwnd)
    {
        ShowWindowAsync(hwnd, SW_RESTORE);
        GetWindowThreadProcessId(hwnd, out var processId);
        AllowSetForegroundWindow(processId);
        var foreground = GetForegroundWindow();
        var foregroundThread = GetWindowThreadProcessId(foreground, out _);
        var targetThread = GetWindowThreadProcessId(hwnd, out _);
        var currentThread = GetCurrentThreadId();
        try
        {
            if (foregroundThread != currentThread) AttachThreadInput(currentThread, foregroundThread, true);
            if (targetThread != currentThread) AttachThreadInput(currentThread, targetThread, true);
            LockSetForegroundWindow(2);
            keybd_event(VK_MENU, 0, 0, UIntPtr.Zero);
            keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            SetWindowPos(hwnd, new IntPtr(-1), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
            SetWindowPos(hwnd, new IntPtr(-2), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW);
            BringWindowToTop(hwnd);
            SetActiveWindow(hwnd);
            SetFocus(hwnd);
            SetForegroundWindow(hwnd);
            SwitchToThisWindow(hwnd, true);
            Thread.Sleep(60);
            return GetForegroundWindow() == hwnd;
        }
        finally
        {
            if (targetThread != currentThread) AttachThreadInput(currentThread, targetThread, false);
            if (foregroundThread != currentThread) AttachThreadInput(currentThread, foregroundThread, false);
        }
    }

    private static IntPtr ParseHandle(string text)
    {
        var value = text.StartsWith("0x", StringComparison.OrdinalIgnoreCase) ? text[2..] : text;
        if (!long.TryParse(value, System.Globalization.NumberStyles.HexNumber, null, out var handle))
            throw new ArgumentException("Window handle is invalid.");
        return new IntPtr(handle);
    }

    private static string ReadWindowText(IntPtr hwnd, int length)
    {
        var builder = new StringBuilder(length + 1);
        GetWindowText(hwnd, builder, builder.Capacity);
        return builder.ToString().Trim();
    }

    private static string ReadClassName(IntPtr hwnd)
    {
        var builder = new StringBuilder(256);
        GetClassName(hwnd, builder, builder.Capacity);
        return builder.ToString();
    }

    private static string ReadMonitor(IntPtr hwnd)
    {
        var monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        var info = new MONITORINFOEX { Size = Marshal.SizeOf<MONITORINFOEX>() };
        return GetMonitorInfo(monitor, ref info) ? info.DeviceName : "Unknown monitor";
    }

    public void Dispose()
    {
        disposed = true;
        reconciliationTimer.Dispose();
        debounceTimer.Dispose();
        if (hook != IntPtr.Zero) UnhookWinEvent(hook);
    }

    private delegate bool EnumWindowsDelegate(IntPtr hwnd, IntPtr lParam);
    private delegate void WinEventDelegate(IntPtr hook, uint eventType, IntPtr hwnd, int objectId, int childId, uint threadId, uint eventTime);

    [StructLayout(LayoutKind.Sequential)] private struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    private struct MONITORINFOEX
    {
        public int Size;
        public RECT Monitor;
        public RECT WorkArea;
        public uint Flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string DeviceName;
    }

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsDelegate callback, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern int GetWindowTextLength(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int maxCount);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder className, int maxCount);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] private static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int index);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool ShowWindowAsync(IntPtr hwnd, int command);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern IntPtr SetActiveWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern IntPtr SetFocus(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll")] private static extern bool LockSetForegroundWindow(uint lockCode);
    [DllImport("user32.dll")] private static extern void SwitchToThisWindow(IntPtr hwnd, bool altTab);
    [DllImport("user32.dll")] private static extern void keybd_event(byte virtualKey, byte scanCode, uint flags, UIntPtr extraInfo);
    [DllImport("user32.dll")] private static extern bool AllowSetForegroundWindow(uint processId);
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint attach, uint attachTo, bool value);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] private static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr module, WinEventDelegate callback, uint processId, uint threadId, uint flags);
    [DllImport("user32.dll")] private static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll")] private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Auto)] private static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFOEX info);
}
