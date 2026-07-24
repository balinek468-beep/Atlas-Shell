using System.Diagnostics;
using System.Runtime.InteropServices;
using AtlasShell.WindowsHost.Protocol;

namespace AtlasShell.WindowsHost.Services;

public sealed class FileManagerService
{
    private const ushort FO_DELETE = 0x0003;
    private const ushort FOF_ALLOWUNDO = 0x0040;
    private const ushort FOF_NOCONFIRMATION = 0x0010;
    private const ushort FOF_NOERRORUI = 0x0400;
    private const ushort FOF_SILENT = 0x0004;
    private readonly IconCacheService icons;

    public FileManagerService(IconCacheService icons)
    {
        this.icons = icons;
    }

    public object GetHome() => new
    {
        homePath = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
        desktopPath = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
        documentsPath = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
        downloadsPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads"),
        picturesPath = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures),
        musicPath = Environment.GetFolderPath(Environment.SpecialFolder.MyMusic),
        videosPath = Environment.GetFolderPath(Environment.SpecialFolder.MyVideos)
    };

    public IReadOnlyList<DriveRecord> GetDrives() => DriveInfo.GetDrives()
        .Where(drive => drive.IsReady)
        .Select(drive => new DriveRecord(drive.VolumeLabel.Length > 0 ? drive.VolumeLabel : drive.Name, drive.RootDirectory.FullName,
            drive.DriveType.ToString(), drive.AvailableFreeSpace, drive.TotalSize))
        .ToArray();

    public IReadOnlyList<FileEntryRecord> List(string directoryPath, bool includeHidden)
    {
        var directory = PathGuard.RequireExistingDirectory(directoryPath);
        var entries = new List<FileEntryRecord>();
        foreach (var item in new DirectoryInfo(directory).EnumerateFileSystemInfos())
        {
            try
            {
                var hidden = item.Attributes.HasFlag(FileAttributes.Hidden) || item.Attributes.HasFlag(FileAttributes.System);
                if (hidden && !includeHidden) continue;
                var isDirectory = item is DirectoryInfo;
                var size = item is FileInfo file ? file.Length : 0;
                var iconExtension = item.Extension.ToLowerInvariant();
                var iconDataUrl = !isDirectory && iconExtension is (".exe" or ".lnk" or ".ico")
                    ? icons.GetIconDataUrl($"file:{item.FullName.ToLowerInvariant()}", item.FullName, null, 64)
                    : null;
                entries.Add(new FileEntryRecord(item.Name, item.FullName, isDirectory, size,
                    new DateTimeOffset(item.LastWriteTimeUtc).ToUnixTimeMilliseconds(), isDirectory ? string.Empty : item.Extension, hidden, iconDataUrl));
            }
            catch
            {
                // A single inaccessible entry should not make its whole parent folder unusable.
            }
        }
        return entries;
    }

    public object Open(string input)
    {
        var path = PathGuard.RequireAbsolute(input);
        if (!File.Exists(path) && !Directory.Exists(path)) throw new FileNotFoundException("The selected item no longer exists.", path);
        _ = Process.Start(new ProcessStartInfo(path) { UseShellExecute = true }) ?? throw new InvalidOperationException("Windows did not open the selected item.");
        return new { message = $"Opening {Path.GetFileName(path)}.", path };
    }

    public object OpenInExplorer(string input)
    {
        var path = PathGuard.RequireAbsolute(input);
        var argument = File.Exists(path) ? $"/select,\"{path}\"" : $"\"{PathGuard.RequireExistingDirectory(path)}\"";
        Process.Start(new ProcessStartInfo("explorer.exe", argument) { UseShellExecute = true });
        return new { message = "Opening Windows File Explorer.", path };
    }

    public object Properties(string input)
    {
        var path = PathGuard.RequireAbsolute(input);
        if (!File.Exists(path) && !Directory.Exists(path)) throw new FileNotFoundException("The selected item no longer exists.", path);
        var info = new SHELLEXECUTEINFO
        {
            cbSize = Marshal.SizeOf<SHELLEXECUTEINFO>(),
            lpVerb = "properties",
            lpFile = path,
            nShow = 5,
            fMask = 0x0000000C
        };
        if (!ShellExecuteEx(ref info)) throw new InvalidOperationException("Windows could not open file properties.");
        return new { message = "Opening properties.", path };
    }

    public object CreateFolder(string parentPath, string name)
    {
        var parent = PathGuard.RequireExistingDirectory(parentPath);
        var cleanName = ValidateName(name);
        var destination = Path.Combine(parent, cleanName);
        Directory.CreateDirectory(destination);
        return new { message = $"Created {cleanName}.", path = destination };
    }

    public object Rename(string sourcePath, string newName)
    {
        var source = PathGuard.RequireAbsolute(sourcePath);
        if (!File.Exists(source) && !Directory.Exists(source)) throw new FileNotFoundException("The selected item no longer exists.", source);
        var destination = Path.Combine(Path.GetDirectoryName(source) ?? throw new InvalidOperationException("The item has no parent folder."), ValidateName(newName));
        if (Directory.Exists(source)) Directory.Move(source, destination);
        else File.Move(source, destination);
        return new { message = $"Renamed to {Path.GetFileName(destination)}.", path = destination };
    }

    public object Copy(string sourcePath, string destinationDirectory)
    {
        var source = PathGuard.RequireAbsolute(sourcePath);
        var destinationRoot = PathGuard.RequireExistingDirectory(destinationDirectory);
        var destination = Path.Combine(destinationRoot, Path.GetFileName(source));
        if (Directory.Exists(source)) CopyDirectory(source, destination);
        else File.Copy(PathGuard.RequireExistingFile(source), destination, overwrite: false);
        return new { message = $"Copied {Path.GetFileName(source)}.", path = destination };
    }

    public object Move(string sourcePath, string destinationDirectory)
    {
        var source = PathGuard.RequireAbsolute(sourcePath);
        var destinationRoot = PathGuard.RequireExistingDirectory(destinationDirectory);
        var destination = Path.Combine(destinationRoot, Path.GetFileName(source));
        if (Directory.Exists(source)) Directory.Move(source, destination);
        else File.Move(PathGuard.RequireExistingFile(source), destination);
        return new { message = $"Moved {Path.GetFileName(source)}.", path = destination };
    }

    public object Duplicate(string sourcePath)
    {
        var source = PathGuard.RequireAbsolute(sourcePath);
        if (!File.Exists(source) && !Directory.Exists(source)) throw new FileNotFoundException("The selected item no longer exists.", source);
        var parent = Path.GetDirectoryName(source) ?? throw new InvalidOperationException("The item has no parent folder.");
        var name = Path.GetFileNameWithoutExtension(source);
        var extension = Directory.Exists(source) ? string.Empty : Path.GetExtension(source);
        var destination = UniquePath(parent, $"{name} - Copy", extension);
        if (Directory.Exists(source)) CopyDirectory(source, destination);
        else File.Copy(source, destination);
        return new { message = $"Duplicated {Path.GetFileName(source)}.", path = destination };
    }

    public object Delete(IReadOnlyList<string> inputs, bool permanent)
    {
        if (inputs.Count == 0) throw new ArgumentException("Select at least one item to delete.");
        var paths = inputs.Select(PathGuard.RequireAbsolute).ToArray();
        foreach (var path in paths)
            if (!File.Exists(path) && !Directory.Exists(path)) throw new FileNotFoundException("A selected item no longer exists.", path);

        if (permanent)
        {
            foreach (var path in paths)
            {
                if (Directory.Exists(path)) Directory.Delete(path, recursive: true);
                else File.Delete(path);
            }
        }
        else
        {
            var operation = new SHFILEOPSTRUCT
            {
                wFunc = FO_DELETE,
                pFrom = string.Join('\0', paths) + "\0\0",
                fFlags = FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT
            };
            var result = SHFileOperation(ref operation);
            if (result != 0 || operation.fAnyOperationsAborted) throw new InvalidOperationException("Windows could not move the selected item to the Recycle Bin.");
        }
        return new { message = permanent ? "Items permanently deleted." : "Items moved to the Recycle Bin.", count = paths.Length };
    }

    private static string ValidateName(string name)
    {
        var trimmed = name.Trim();
        if (trimmed.Length is 0 or > 255 || trimmed.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 || trimmed is "." or "..")
            throw new ArgumentException("The file or folder name is invalid.");
        return trimmed;
    }

    private static void CopyDirectory(string source, string destination)
    {
        Directory.CreateDirectory(destination);
        foreach (var file in Directory.EnumerateFiles(source)) File.Copy(file, Path.Combine(destination, Path.GetFileName(file)));
        foreach (var directory in Directory.EnumerateDirectories(source)) CopyDirectory(directory, Path.Combine(destination, Path.GetFileName(directory)));
    }

    private static string UniquePath(string parent, string name, string extension)
    {
        for (var index = 0; index < 1000; index++)
        {
            var suffix = index == 0 ? string.Empty : $" {index + 1}";
            var candidate = Path.Combine(parent, $"{name}{suffix}{extension}");
            if (!File.Exists(candidate) && !Directory.Exists(candidate)) return candidate;
        }
        throw new IOException("Could not allocate a duplicate name in this folder.");
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct SHFILEOPSTRUCT
    {
        public IntPtr hwnd;
        public ushort wFunc;
        [MarshalAs(UnmanagedType.LPWStr)] public string pFrom;
        [MarshalAs(UnmanagedType.LPWStr)] public string? pTo;
        public ushort fFlags;
        [MarshalAs(UnmanagedType.Bool)] public bool fAnyOperationsAborted;
        public IntPtr hNameMappings;
        [MarshalAs(UnmanagedType.LPWStr)] public string? lpszProgressTitle;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct SHELLEXECUTEINFO
    {
        public int cbSize;
        public uint fMask;
        public IntPtr hwnd;
        [MarshalAs(UnmanagedType.LPWStr)] public string lpVerb;
        [MarshalAs(UnmanagedType.LPWStr)] public string lpFile;
        [MarshalAs(UnmanagedType.LPWStr)] public string? lpParameters;
        [MarshalAs(UnmanagedType.LPWStr)] public string? lpDirectory;
        public int nShow;
        public IntPtr hInstApp;
        public IntPtr lpIDList;
        [MarshalAs(UnmanagedType.LPWStr)] public string? lpClass;
        public IntPtr hkeyClass;
        public uint dwHotKey;
        public IntPtr hIcon;
        public IntPtr hProcess;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] private static extern int SHFileOperation(ref SHFILEOPSTRUCT operation);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)] private static extern bool ShellExecuteEx(ref SHELLEXECUTEINFO info);
}
