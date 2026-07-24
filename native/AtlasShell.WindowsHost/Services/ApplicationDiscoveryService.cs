using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using AtlasShell.WindowsHost.Protocol;
using Microsoft.Win32;

namespace AtlasShell.WindowsHost.Services;

public sealed class ApplicationDiscoveryService
{
    private readonly Dictionary<string, AppRecord> applications = new(StringComparer.OrdinalIgnoreCase);
    private readonly IconCacheService iconCache;

    public ApplicationDiscoveryService(IconCacheService iconCache)
    {
        this.iconCache = iconCache;
    }

    public IReadOnlyList<AppRecord> Applications => applications.Values
        .OrderBy(app => app.DisplayName, StringComparer.CurrentCultureIgnoreCase)
        .ThenBy(app => app.Source, StringComparer.OrdinalIgnoreCase)
        .ToArray();

    public async Task<IReadOnlyList<AppRecord>> DiscoverAsync(CancellationToken cancellationToken)
    {
        applications.Clear();
        DiscoverStartMenu(Environment.GetFolderPath(Environment.SpecialFolder.StartMenu), "user-start-menu");
        DiscoverStartMenu(Environment.GetFolderPath(Environment.SpecialFolder.CommonStartMenu), "system-start-menu");
        DiscoverRegistryApplications(RegistryHive.CurrentUser);
        DiscoverRegistryApplications(RegistryHive.LocalMachine);
        await DiscoverPackagedApplicationsAsync(cancellationToken);

        return Applications;
    }

    public AppRecord RegisterManual(string displayName, string executablePath)
    {
        var path = PathGuard.RequireExistingFile(executablePath, ".exe");
        var record = CreateRecord(
            displayName.Trim(),
            "executable",
            path,
            path,
            null,
            Path.GetDirectoryName(path),
            path,
            null,
            "manual");
        applications[record.Id] = record;
        return record;
    }

    public AppRecord? Find(string id) => applications.GetValueOrDefault(id);

    public AppRecord? MatchExecutable(string? executablePath)
    {
        if (string.IsNullOrWhiteSpace(executablePath)) return null;
        var normalized = ApplicationIdentityResolver.NormalizePath(executablePath);
        if (normalized is null) return null;
        var exact = applications.Values.FirstOrDefault(app =>
            !string.IsNullOrWhiteSpace(app.ExecutablePath) &&
            string.Equals(ApplicationIdentityResolver.NormalizePath(app.ExecutablePath), normalized, StringComparison.OrdinalIgnoreCase));
        if (exact is not null) return exact;
        var identityKey = ApplicationIdentityResolver.Resolve(null, normalized, normalized, Path.GetFileNameWithoutExtension(normalized));
        return applications.Values.FirstOrDefault(app => string.Equals(app.IdentityKey, identityKey, StringComparison.OrdinalIgnoreCase));
    }

    public AppRecord? MatchPackagedWindowTitle(string title)
    {
        var normalized = title.Trim();
        if (normalized.Length < 2) return null;
        var packaged = applications.Values.Where(app => app.TargetType == "packaged" && app.Available).ToArray();
        var exact = packaged.FirstOrDefault(app => string.Equals(app.DisplayName.Trim(), normalized, StringComparison.CurrentCultureIgnoreCase));
        if (exact is not null) return exact;
        return packaged
            .Where(app => app.DisplayName.Trim().Length >= 4 && normalized.Contains(app.DisplayName.Trim(), StringComparison.CurrentCultureIgnoreCase))
            .OrderByDescending(app => app.DisplayName.Length)
            .FirstOrDefault();
    }

    public IReadOnlyList<AppRecord> RebuildIcons(string mode)
    {
        if (mode is not ("missing" or "all")) throw new ArgumentException("Icon rebuild mode is invalid.");
        if (mode == "all") iconCache.ClearAll();
        foreach (var id in applications.Keys.ToArray())
        {
            var app = applications[id];
            if (mode == "missing" && !string.IsNullOrWhiteSpace(app.IconDataUrl)) continue;
            applications[id] = app with
            {
                IconDataUrl = iconCache.GetIconDataUrl(app.IdentityKey, app.IconSource ?? app.ExecutablePath, app.AppUserModelId, 128, force: true)
            };
        }
        return Applications;
    }

    public object Launch(string applicationId)
    {
        var app = Find(applicationId) ?? throw new InvalidOperationException("The selected application is no longer in the application index.");
        if (!app.Available) throw new FileNotFoundException($"{app.DisplayName} is no longer available.", app.LaunchPath);

        ProcessStartInfo startInfo;
        if (app.TargetType == "packaged")
        {
            if (string.IsNullOrWhiteSpace(app.AppUserModelId)) throw new InvalidOperationException("Packaged application identity is missing.");
            startInfo = new ProcessStartInfo("explorer.exe", $"shell:AppsFolder\\{app.AppUserModelId}") { UseShellExecute = true };
        }
        else
        {
            startInfo = new ProcessStartInfo(app.LaunchPath)
            {
                UseShellExecute = true,
                Arguments = app.Arguments ?? string.Empty,
                WorkingDirectory = Directory.Exists(app.WorkingDirectory) ? app.WorkingDirectory : string.Empty
            };
        }

        _ = Process.Start(startInfo) ?? throw new InvalidOperationException($"Windows did not start {app.DisplayName}.");
        return new { message = $"Opening {app.DisplayName}.", applicationId = app.Id };
    }

    private void DiscoverStartMenu(string root, string source)
    {
        if (string.IsNullOrWhiteSpace(root) || !Directory.Exists(root)) return;

        IEnumerable<string> shortcutPaths;
        try
        {
            shortcutPaths = Directory.EnumerateFiles(root, "*.lnk", SearchOption.AllDirectories).ToArray();
        }
        catch
        {
            return;
        }

        foreach (var shortcutPath in shortcutPaths)
        {
            try
            {
                var resolved = ShellLinkResolver.Resolve(shortcutPath);
                var displayName = Path.GetFileNameWithoutExtension(shortcutPath);
                var executable = File.Exists(resolved.TargetPath) ? resolved.TargetPath : null;
                var record = CreateRecord(
                    displayName,
                    "startMenuShortcut",
                    shortcutPath,
                    executable,
                    resolved.Arguments,
                    resolved.WorkingDirectory,
                    string.IsNullOrWhiteSpace(resolved.IconPath) ? executable : $"{resolved.IconPath},{resolved.IconIndex}",
                    null,
                    source);
                Add(record);
            }
            catch
            {
                // Broken Start Menu shortcuts are ignored and remain available through Explorer.
            }
        }
    }

    private void DiscoverRegistryApplications(RegistryHive hive)
    {
        foreach (var view in new[] { RegistryView.Registry64, RegistryView.Registry32 })
        {
            try
            {
                using var baseKey = RegistryKey.OpenBaseKey(hive, view);
                DiscoverAppPaths(baseKey, hive, view);
                DiscoverUninstallEntries(baseKey, hive, view);
            }
            catch
            {
                // Registry view may be unavailable for the current architecture or account.
            }
        }
    }

    private void DiscoverAppPaths(RegistryKey baseKey, RegistryHive hive, RegistryView view)
    {
        using var root = baseKey.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths");
        if (root is null) return;
        foreach (var subKeyName in root.GetSubKeyNames())
        {
            using var subKey = root.OpenSubKey(subKeyName);
            var executable = CleanDisplayIconPath(subKey?.GetValue(null) as string);
            if (string.IsNullOrWhiteSpace(executable) || !File.Exists(executable)) continue;
            var name = FileVersionInfo.GetVersionInfo(executable).FileDescription;
            if (string.IsNullOrWhiteSpace(name)) name = Path.GetFileNameWithoutExtension(executable);
            Add(CreateRecord(name, "executable", executable, executable, null, Path.GetDirectoryName(executable), executable, null,
                $"app-paths:{hive}:{view}"));
        }
    }

    private void DiscoverUninstallEntries(RegistryKey baseKey, RegistryHive hive, RegistryView view)
    {
        using var root = baseKey.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall");
        if (root is null) return;
        foreach (var subKeyName in root.GetSubKeyNames())
        {
            using var subKey = root.OpenSubKey(subKeyName);
            var displayName = subKey?.GetValue("DisplayName") as string;
            var displayIconSource = CleanDisplayIconSource(subKey?.GetValue("DisplayIcon") as string);
            var displayIcon = CleanDisplayIconPath(displayIconSource);
            if (string.IsNullOrWhiteSpace(displayName) || string.IsNullOrWhiteSpace(displayIcon) || !File.Exists(displayIcon)) continue;
            if (!string.Equals(Path.GetExtension(displayIcon), ".exe", StringComparison.OrdinalIgnoreCase)) continue;
            if (Path.GetFileNameWithoutExtension(displayIcon).Contains("uninstall", StringComparison.OrdinalIgnoreCase) ||
                Path.GetFileNameWithoutExtension(displayIcon).StartsWith("unins", StringComparison.OrdinalIgnoreCase)) continue;
            Add(CreateRecord(displayName, "executable", displayIcon, displayIcon, null, Path.GetDirectoryName(displayIcon), displayIconSource, null,
                $"installed-registry:{hive}:{view}"));
        }
    }

    private async Task DiscoverPackagedApplicationsAsync(CancellationToken cancellationToken)
    {
        const string command = "Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress";
        try
        {
            using var process = Process.Start(new ProcessStartInfo("powershell.exe")
            {
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                Arguments = $"-NoLogo -NoProfile -NonInteractive -Command \"{command}\""
            });
            if (process is null) return;
            var output = await process.StandardOutput.ReadToEndAsync(cancellationToken);
            await process.WaitForExitAsync(cancellationToken);
            if (process.ExitCode != 0 || string.IsNullOrWhiteSpace(output)) return;

            using var document = JsonDocument.Parse(output);
            var elements = document.RootElement.ValueKind == JsonValueKind.Array
                ? document.RootElement.EnumerateArray().ToArray()
                : new[] { document.RootElement };
            foreach (var element in elements)
            {
                if (!element.TryGetProperty("Name", out var nameNode) || !element.TryGetProperty("AppID", out var idNode)) continue;
                var name = nameNode.GetString();
                var appUserModelId = idNode.GetString();
                if (string.IsNullOrWhiteSpace(name) || string.IsNullOrWhiteSpace(appUserModelId)) continue;
                Add(CreateRecord(name, "packaged", appUserModelId, null, null, null, null, appUserModelId, "packaged-start-apps"));
            }
        }
        catch
        {
            // Packaged application discovery is an optional source; other sources remain usable.
        }
    }

    private AppRecord CreateRecord(
        string displayName,
        string targetType,
        string launchPath,
        string? executablePath,
        string? arguments,
        string? workingDirectory,
        string? iconSource,
        string? appUserModelId,
        string source)
    {
        var identity = $"{source}|{targetType}|{launchPath}|{arguments}|{appUserModelId}";
        var id = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(identity))).ToLowerInvariant()[..24];
        var identityKey = ApplicationIdentityResolver.Resolve(appUserModelId, executablePath, launchPath, displayName, arguments);
        var iconDataUrl = iconCache.GetIconDataUrl(identityKey, iconSource ?? executablePath, appUserModelId);
        var available = targetType == "packaged" || File.Exists(launchPath);
        return new AppRecord(id, identityKey, displayName.Trim(), targetType, launchPath, executablePath, arguments, workingDirectory,
            iconSource, iconDataUrl, appUserModelId, source, available);
    }

    private void Add(AppRecord record)
    {
        if (!record.Available) return;
        if (applications.Values.Any(existing =>
                string.Equals(existing.TargetType, record.TargetType, StringComparison.OrdinalIgnoreCase) &&
                string.Equals(existing.LaunchPath, record.LaunchPath, StringComparison.OrdinalIgnoreCase) &&
                string.Equals(existing.Arguments ?? string.Empty, record.Arguments ?? string.Empty, StringComparison.Ordinal))) return;
        applications[record.Id] = record;
    }

    private static string? CleanDisplayIconSource(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        return Environment.ExpandEnvironmentVariables(value.Trim()).Trim();
    }

    private static string? CleanDisplayIconPath(string? value)
    {
        var source = CleanDisplayIconSource(value);
        if (source is null) return null;
        var comma = source.LastIndexOf(',');
        if (comma > 2 && int.TryParse(source[(comma + 1)..].Trim(), out _)) source = source[..comma];
        return source.Trim().Trim('"');
    }
}

internal static class PathGuard
{
    public static string RequireAbsolute(string input)
    {
        if (string.IsNullOrWhiteSpace(input) || !Path.IsPathFullyQualified(input))
            throw new ArgumentException("A fully qualified Windows path is required.");
        var normalized = Path.GetFullPath(Environment.ExpandEnvironmentVariables(input));
        if (normalized.StartsWith(@"\\.\", StringComparison.OrdinalIgnoreCase) ||
            normalized.StartsWith(@"\\?\", StringComparison.OrdinalIgnoreCase))
            throw new UnauthorizedAccessException("Windows device paths are not allowed.");
        return normalized;
    }

    public static string RequireExistingFile(string input, string? extension = null)
    {
        var path = RequireAbsolute(input);
        if (!File.Exists(path)) throw new FileNotFoundException("The selected file no longer exists.", path);
        if (extension is not null && !string.Equals(Path.GetExtension(path), extension, StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException($"Only {extension} files are accepted for this operation.");
        return path;
    }

    public static string RequireExistingDirectory(string input)
    {
        var path = RequireAbsolute(input);
        if (!Directory.Exists(path)) throw new DirectoryNotFoundException($"The folder does not exist: {path}");
        return path;
    }
}

internal sealed record ShellLinkInfo(string TargetPath, string Arguments, string WorkingDirectory, string IconPath, int IconIndex);

internal static class ShellLinkResolver
{
    public static ShellLinkInfo Resolve(string shortcutPath)
    {
        var link = (IShellLinkW)new ShellLink();
        ((System.Runtime.InteropServices.ComTypes.IPersistFile)link).Load(shortcutPath, 0);
        var target = new StringBuilder(1024);
        var arguments = new StringBuilder(1024);
        var workingDirectory = new StringBuilder(1024);
        var icon = new StringBuilder(1024);
        link.GetPath(target, target.Capacity, out _, 0);
        link.GetArguments(arguments, arguments.Capacity);
        link.GetWorkingDirectory(workingDirectory, workingDirectory.Capacity);
        link.GetIconLocation(icon, icon.Capacity, out var iconIndex);
        Marshal.FinalReleaseComObject(link);
        return new ShellLinkInfo(target.ToString(), arguments.ToString(), workingDirectory.ToString(), icon.ToString(), iconIndex);
    }

    [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
    private class ShellLink { }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
    private interface IShellLinkW
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cch, out WIN32_FIND_DATA pfd, uint flags);
        void GetIDList(out IntPtr ppidl);
        void SetIDList(IntPtr pidl);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder name, int cch);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string name);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder directory, int cch);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string directory);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder args, int cch);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string args);
        void GetHotkey(out short hotkey);
        void SetHotkey(short hotkey);
        void GetShowCmd(out int showCmd);
        void SetShowCmd(int showCmd);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder iconPath, int cch, out int iconIndex);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string iconPath, int iconIndex);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
        void Resolve(IntPtr hwnd, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct WIN32_FIND_DATA
    {
        public uint FileAttributes;
        public System.Runtime.InteropServices.ComTypes.FILETIME CreationTime;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastAccessTime;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWriteTime;
        public uint FileSizeHigh;
        public uint FileSizeLow;
        public uint Reserved0;
        public uint Reserved1;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string FileName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 14)] public string AlternateFileName;
    }
}
