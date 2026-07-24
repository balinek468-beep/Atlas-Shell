using System.Runtime.InteropServices;

namespace AtlasShell.WindowsHost.Services;

public sealed class TaskbarService
{
    private const int SW_HIDE = 0;
    private const int SW_SHOW = 5;
    private bool hiddenByHost;

    public bool HiddenByHost => hiddenByHost;

    public object SetHidden(bool hidden)
    {
        var windows = FindTaskbarWindows();
        if (windows.Count == 0) throw new InvalidOperationException("Windows taskbar windows were not found.");
        foreach (var hwnd in windows) ShowWindow(hwnd, hidden ? SW_HIDE : SW_SHOW);
        hiddenByHost = hidden;
        return new { hidden, taskbarWindowCount = windows.Count, message = hidden ? "Windows taskbar hidden." : "Windows taskbar restored." };
    }

    public bool Restore()
    {
        try
        {
            var windows = FindTaskbarWindows();
            if (windows.Count == 0) return false;
            foreach (var hwnd in windows) ShowWindow(hwnd, SW_SHOW);
            hiddenByHost = false;
            return windows.All(IsWindowVisible);
        }
        catch
        {
            hiddenByHost = false;
            return false;
        }
    }

    public bool BringDesktopForward()
    {
        var desktop = FindWindow("Progman", null);
        if (desktop == IntPtr.Zero) return false;
        ShowWindow(desktop, SW_SHOW);
        return SetForegroundWindow(desktop);
    }

    private static List<IntPtr> FindTaskbarWindows()
    {
        var result = new List<IntPtr>();
        var primary = FindWindow("Shell_TrayWnd", null);
        if (primary != IntPtr.Zero) result.Add(primary);
        var current = IntPtr.Zero;
        while (true)
        {
            current = FindWindowEx(IntPtr.Zero, current, "Shell_SecondaryTrayWnd", null);
            if (current == IntPtr.Zero) break;
            result.Add(current);
        }
        return result;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindow(string className, string? windowName);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr childAfter, string className, string? windowName);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hwnd, int command);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
}
