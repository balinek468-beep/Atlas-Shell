using System.Diagnostics;
using System.Runtime.InteropServices;

namespace AtlasShell.WindowsHost.Services;

public sealed class PowerService
{
    public object Execute(string action)
    {
        switch (action)
        {
            case "lock":
                if (!LockWorkStation()) throw new InvalidOperationException("Windows rejected the lock request.");
                break;
            case "sleep":
                if (!SetSuspendState(false, false, false)) throw new InvalidOperationException("Sleep is unavailable on this device.");
                break;
            case "signOut":
                StartShutdown("/l");
                break;
            case "restart":
                StartShutdown("/r /t 0");
                break;
            case "shutdown":
                StartShutdown("/s /t 0");
                break;
            default:
                throw new ArgumentException("Unsupported power action.");
        }
        return new { message = action switch { "signOut" => "Signing out.", "shutdown" => "Shutting down.", _ => $"Windows {action} requested." }, action };
    }

    private static void StartShutdown(string fixedArguments)
    {
        _ = Process.Start(new ProcessStartInfo("shutdown.exe", fixedArguments) { UseShellExecute = false, CreateNoWindow = true })
            ?? throw new InvalidOperationException("Windows did not accept the power request.");
    }

    [DllImport("user32.dll")] private static extern bool LockWorkStation();
    [DllImport("powrprof.dll", SetLastError = true)] private static extern bool SetSuspendState(bool hibernate, bool forceCritical, bool disableWakeEvent);
}
