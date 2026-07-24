using System.Text.RegularExpressions;

namespace AtlasShell.WindowsHost;

internal static class Program
{
    [STAThread]
    private static async Task<int> Main(string[] args)
    {
        var pipeName = ReadArgument(args, "--pipe-name") ?? "atlas-shell-windows-host";
        if (!Regex.IsMatch(pipeName, "^[A-Za-z0-9._-]{1,120}$")) return 2;
        var parentText = ReadArgument(args, "--parent-pid");
        _ = int.TryParse(parentText, out var parentProcessId);
        var restoreTaskbar = args.Contains("--restore-taskbar", StringComparer.OrdinalIgnoreCase);

        try
        {
            await using var host = new HostRuntime(pipeName, parentProcessId);
            await host.RunAsync(restoreTaskbar);
            return 0;
        }
        catch
        {
            return 1;
        }
    }

    private static string? ReadArgument(IReadOnlyList<string> args, string name)
    {
        for (var index = 0; index < args.Count - 1; index++)
            if (string.Equals(args[index], name, StringComparison.OrdinalIgnoreCase)) return args[index + 1];
        return null;
    }
}
