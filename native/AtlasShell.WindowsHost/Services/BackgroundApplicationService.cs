using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using AtlasShell.WindowsHost.Protocol;
using Microsoft.Win32;

namespace AtlasShell.WindowsHost.Services;

public sealed class BackgroundApplicationService
{
    private static readonly HashSet<string> ProtectedProcessNames = new(StringComparer.OrdinalIgnoreCase)
    {
        "csrss", "dwm", "fontdrvhost", "lsass", "registry", "services", "sihost", "smss",
        "startmenuexperiencehost", "svchost", "system", "taskhostw", "wininit", "winlogon"
    };

    private readonly ApplicationDiscoveryService applications;
    private readonly IconCacheService icons;
    private readonly FileManagerService files;
    private readonly int parentProcessId;
    private readonly string? parentExecutablePath;
    private readonly Dictionary<string, BackgroundTarget> targets = new(StringComparer.OrdinalIgnoreCase);

    public BackgroundApplicationService(
        ApplicationDiscoveryService applications,
        IconCacheService icons,
        FileManagerService files,
        int parentProcessId)
    {
        this.applications = applications;
        this.icons = icons;
        this.files = files;
        this.parentProcessId = parentProcessId;
        try
        {
            using var parent = parentProcessId > 0 ? Process.GetProcessById(parentProcessId) : null;
            parentExecutablePath = ApplicationIdentityResolver.NormalizePath(parent?.MainModule?.FileName);
        }
        catch { parentExecutablePath = null; }
    }

    public BackgroundApplicationsSnapshot Capture(IReadOnlyList<NativeWindowRecord> visibleWindows)
    {
        var visibleProcessIds = visibleWindows.Select(window => window.ProcessId).ToHashSet();
        var visibleIdentities = visibleWindows.Where(window => window.IdentityKey is not null).Select(window => window.IdentityKey!).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var startupEntries = ReadCurrentUserStartupEntries();
        var groups = new Dictionary<string, MutableBackgroundGroup>(StringComparer.OrdinalIgnoreCase);

        foreach (var process in Process.GetProcesses())
        {
            try
            {
                if (process.Id is 0 or 4 || process.Id == Environment.ProcessId || process.Id == parentProcessId) continue;
                if (process.SessionId != Process.GetCurrentProcess().SessionId || ProtectedProcessNames.Contains(process.ProcessName)) continue;
                var executablePath = process.MainModule?.FileName;
                if (parentExecutablePath is not null && string.Equals(
                    ApplicationIdentityResolver.NormalizePath(executablePath),
                    parentExecutablePath,
                    StringComparison.OrdinalIgnoreCase)) continue;
                if (!IsSafeUserApplication(executablePath)) continue;
                var application = applications.MatchExecutable(executablePath);
                var displayName = application?.DisplayName
                    ?? process.MainModule?.FileVersionInfo.FileDescription
                    ?? process.ProcessName;
                if (string.IsNullOrWhiteSpace(displayName)) displayName = process.ProcessName;
                var identityKey = application?.IdentityKey
                    ?? ApplicationIdentityResolver.Resolve(null, executablePath, executablePath, displayName);
                if (visibleProcessIds.Contains(process.Id) || visibleIdentities.Contains(identityKey)) continue;

                if (!groups.TryGetValue(identityKey, out var group))
                {
                    group = new MutableBackgroundGroup(identityKey, displayName, executablePath, application);
                    groups[identityKey] = group;
                }
                group.ProcessIds.Add(process.Id);
                if (process.MainWindowHandle != IntPtr.Zero) group.ClosableProcessIds.Add(process.Id);
            }
            catch
            {
                // Processes can exit or deny metadata access during enumeration.
            }
            finally
            {
                process.Dispose();
            }
        }

        foreach (var startup in startupEntries)
        {
            if (!groups.TryGetValue(startup.IdentityKey, out var group))
            {
                group = new MutableBackgroundGroup(startup.IdentityKey, startup.DisplayName, startup.ExecutablePath, startup.Application);
                groups[startup.IdentityKey] = group;
            }
            group.StartupConfigured = true;
        }

        targets.Clear();
        var records = new List<BackgroundApplicationRecord>();
        foreach (var group in groups.Values.OrderBy(item => item.DisplayName, StringComparer.CurrentCultureIgnoreCase))
        {
            var categories = new List<string>();
            if (group.StartupConfigured) categories.Add("startup");
            if (group.ProcessIds.Count > 0) categories.Add("background");
            var id = $"bg-{ShortHash(group.IdentityKey)}";
            var publisher = ReadPublisher(group.ExecutablePath);
            var iconDataUrl = group.Application?.IconDataUrl
                ?? icons.GetIconDataUrl(group.IdentityKey, group.ExecutablePath, null);
            var canOpen = group.Application is not null || (group.ExecutablePath is not null && File.Exists(group.ExecutablePath));
            var canClose = group.ProcessIds.Count > 0 && group.ClosableProcessIds.Count > 0;
            var canTerminate = group.ProcessIds.Count > 0 && IsSafeUserApplication(group.ExecutablePath);
            var record = new BackgroundApplicationRecord(
                id,
                group.IdentityKey,
                group.DisplayName,
                categories,
                iconDataUrl,
                group.ProcessIds.Count,
                group.ProcessIds.Count > 0 ? "running" : "not-running",
                "unavailable",
                group.StartupConfigured ? "enabled" : "not-configured",
                group.ExecutablePath,
                publisher,
                canOpen,
                canClose,
                canTerminate,
                group.ExecutablePath is not null && File.Exists(group.ExecutablePath),
                group.ExecutablePath is not null && File.Exists(group.ExecutablePath),
                false,
                false);
            records.Add(record);
            targets[id] = new BackgroundTarget(group.Application?.Id, group.ExecutablePath, group.ProcessIds.ToArray(), group.ClosableProcessIds.ToHashSet());
        }

        var hostPath = Environment.ProcessPath;
        var hostIdentity = "atlas-native-host";
        var hostId = "shell-service-native-host";
        records.Add(new BackgroundApplicationRecord(
            hostId,
            hostIdentity,
            "ATLAS Windows Host",
            ["shell-service"],
            icons.GetIconDataUrl(hostIdentity, hostPath, null, 48),
            1,
            "shell-service",
            "not-detected",
            "not-configured",
            hostPath,
            ReadPublisher(hostPath),
            false,
            false,
            false,
            hostPath is not null,
            hostPath is not null,
            false,
            true));
        if (hostPath is not null) targets[hostId] = new BackgroundTarget(null, hostPath, [], new HashSet<int>());

        return new BackgroundApplicationsSnapshot(records, false, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
    }

    public object Perform(string applicationId, string action)
    {
        var target = targets.GetValueOrDefault(applicationId)
            ?? throw new InvalidOperationException("The selected background application is no longer available.");
        return action switch
        {
            "open" => Open(target),
            "close" => Close(target),
            "endTask" => EndTask(target),
            "openLocation" => files.OpenInExplorer(RequireTargetPath(target)),
            "properties" => files.Properties(RequireTargetPath(target)),
            _ => throw new InvalidOperationException("The background action is not in the allowlist.")
        };
    }

    private object Open(BackgroundTarget target)
    {
        if (target.ApplicationId is not null) return applications.Launch(target.ApplicationId);
        var path = RequireTargetPath(target);
        _ = Process.Start(new ProcessStartInfo(path) { UseShellExecute = true })
            ?? throw new InvalidOperationException("Windows did not start the selected background application.");
        return new { message = "Opening background application." };
    }

    private static object Close(BackgroundTarget target)
    {
        if (target.ClosableProcessIds.Count == 0) throw new InvalidOperationException("This application does not expose a safe normal-close target.");
        var requested = 0;
        foreach (var processId in target.ProcessIds)
        {
            if (!target.ClosableProcessIds.Contains(processId)) continue;
            try
            {
                using var process = Process.GetProcessById(processId);
                if (process.CloseMainWindow()) requested++;
            }
            catch { }
        }
        if (requested == 0) throw new InvalidOperationException("The application did not accept a normal close request.");
        return new { message = "Normal close requested.", requested };
    }

    private static object EndTask(BackgroundTarget target)
    {
        var expectedPath = ApplicationIdentityResolver.NormalizePath(target.ExecutablePath);
        if (!IsSafeUserApplication(expectedPath) || target.ProcessIds.Count == 0)
            throw new InvalidOperationException("This process group is not eligible for guarded termination.");

        var ended = 0;
        foreach (var processId in target.ProcessIds)
        {
            try
            {
                using var process = Process.GetProcessById(processId);
                if (process.SessionId != Process.GetCurrentProcess().SessionId ||
                    process.Id is 0 or 4 ||
                    ProtectedProcessNames.Contains(process.ProcessName)) continue;
                var currentPath = ApplicationIdentityResolver.NormalizePath(process.MainModule?.FileName);
                if (!string.Equals(currentPath, expectedPath, StringComparison.OrdinalIgnoreCase)) continue;
                process.Kill(entireProcessTree: false);
                ended++;
            }
            catch
            {
                // A process may exit, change, or deny access between capture and the request.
            }
        }
        if (ended == 0) throw new InvalidOperationException("No matching user process could be ended safely.");
        return new { message = ended == 1 ? "Task ended." : $"Ended {ended} related tasks.", ended };
    }

    private static string RequireTargetPath(BackgroundTarget target)
    {
        if (target.ExecutablePath is null || !File.Exists(target.ExecutablePath))
            throw new InvalidOperationException("The application executable is no longer available.");
        return target.ExecutablePath;
    }

    private IReadOnlyList<StartupEntry> ReadCurrentUserStartupEntries()
    {
        var result = new List<StartupEntry>();
        try
        {
            using var run = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run");
            if (run is not null)
            {
                foreach (var name in run.GetValueNames())
                {
                    var executablePath = ParseExecutablePath(run.GetValue(name) as string);
                    AddStartupEntry(result, name, executablePath);
                }
            }
        }
        catch { }

        var startupFolder = Environment.GetFolderPath(Environment.SpecialFolder.Startup);
        if (Directory.Exists(startupFolder))
        {
            foreach (var shortcut in Directory.EnumerateFiles(startupFolder, "*.lnk", SearchOption.TopDirectoryOnly))
            {
                try
                {
                    var resolved = ShellLinkResolver.Resolve(shortcut);
                    AddStartupEntry(result, Path.GetFileNameWithoutExtension(shortcut), resolved.TargetPath);
                }
                catch { }
            }
        }
        return result;
    }

    private void AddStartupEntry(List<StartupEntry> entries, string displayName, string? executablePath)
    {
        if (!IsSafeUserApplication(executablePath)) return;
        var application = applications.MatchExecutable(executablePath);
        var identityKey = application?.IdentityKey
            ?? ApplicationIdentityResolver.Resolve(null, executablePath, executablePath, displayName);
        if (entries.Any(entry => string.Equals(entry.IdentityKey, identityKey, StringComparison.OrdinalIgnoreCase))) return;
        entries.Add(new StartupEntry(identityKey, application?.DisplayName ?? displayName, executablePath, application));
    }

    private static string? ParseExecutablePath(string? command)
    {
        if (string.IsNullOrWhiteSpace(command)) return null;
        var expanded = Environment.ExpandEnvironmentVariables(command.Trim());
        if (expanded.StartsWith('"'))
        {
            var closingQuote = expanded.IndexOf('"', 1);
            return closingQuote > 1 ? expanded[1..closingQuote] : null;
        }
        var executableEnd = expanded.IndexOf(".exe", StringComparison.OrdinalIgnoreCase);
        return executableEnd >= 0 ? expanded[..(executableEnd + 4)].Trim() : null;
    }

    private static bool IsSafeUserApplication(string? executablePath)
    {
        var normalized = ApplicationIdentityResolver.NormalizePath(executablePath);
        if (normalized is null || !File.Exists(normalized)) return false;
        var windows = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        if (!string.IsNullOrWhiteSpace(windows) && normalized.StartsWith(windows + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) return false;
        return !ProtectedProcessNames.Contains(Path.GetFileNameWithoutExtension(normalized));
    }

    private static string? ReadPublisher(string? executablePath)
    {
        if (executablePath is null || !File.Exists(executablePath)) return null;
        try { return FileVersionInfo.GetVersionInfo(executablePath).CompanyName; }
        catch { return null; }
    }

    private static string ShortHash(string value) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant()[..24];

    private sealed class MutableBackgroundGroup(string identityKey, string displayName, string? executablePath, AppRecord? application)
    {
        public string IdentityKey { get; } = identityKey;
        public string DisplayName { get; } = displayName;
        public string? ExecutablePath { get; } = executablePath;
        public AppRecord? Application { get; } = application;
        public List<int> ProcessIds { get; } = [];
        public List<int> ClosableProcessIds { get; } = [];
        public bool StartupConfigured { get; set; }
    }

    private sealed record StartupEntry(string IdentityKey, string DisplayName, string? ExecutablePath, AppRecord? Application);
    private sealed record BackgroundTarget(string? ApplicationId, string? ExecutablePath, IReadOnlyList<int> ProcessIds, IReadOnlySet<int> ClosableProcessIds);
}
