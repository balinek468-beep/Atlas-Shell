using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using AtlasShell.WindowsHost.Protocol;

namespace AtlasShell.WindowsHost.Services;

public sealed class IconCacheService
{
    private const string IconPipelineVersion = "transparent-matte-v3";
    private static readonly int[] VariantSizes = [16, 24, 32, 48, 64, 128, 256];
    private readonly object sync = new();
    private readonly Dictionary<string, IconExtractionErrorRecord> errors = new(StringComparer.OrdinalIgnoreCase);

    public IconCacheService()
    {
        CachePath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "ATLAS Shell",
            "icon-cache");
        Directory.CreateDirectory(CachePath);
    }

    public string CachePath { get; }

    public string? GetIconDataUrl(
        string identityKey,
        string? iconSource,
        string? appUserModelId,
        int preferredSize = 128,
        bool force = false)
    {
        var source = ResolveSource(iconSource);
        var sourceIdentity = source?.Path ?? appUserModelId;
        if (string.IsNullOrWhiteSpace(sourceIdentity)) return null;
        var modified = source is not null && File.Exists(source.Path)
            ? File.GetLastWriteTimeUtc(source.Path).Ticks
            : 0;
        var cacheKey = Hash($"{IconPipelineVersion}|{identityKey}|{sourceIdentity}|{source?.Index ?? 0}|{modified}");
        var cacheDirectory = Path.Combine(CachePath, cacheKey);
        var selectedSize = VariantSizes.OrderBy(size => Math.Abs(size - preferredSize)).First();
        var selectedFile = Path.Combine(cacheDirectory, $"{selectedSize}.png");

        try
        {
            if (force && Directory.Exists(cacheDirectory)) Directory.Delete(cacheDirectory, true);
            if (!File.Exists(selectedFile))
            {
                Directory.CreateDirectory(cacheDirectory);
                using var sourceImage = ExtractBestImage(source, appUserModelId, 256)
                    ?? throw new InvalidOperationException("Windows did not return an icon resource.");
                using var preparedImage = PrepareImage(sourceImage);
                foreach (var size in VariantSizes) SaveVariant(preparedImage, Path.Combine(cacheDirectory, $"{size}.png"), size);
            }
            lock (sync) errors.Remove($"{identityKey}|{sourceIdentity}");
            return $"data:image/png;base64,{Convert.ToBase64String(File.ReadAllBytes(selectedFile))}";
        }
        catch (Exception error)
        {
            RecordError(identityKey, sourceIdentity, error.GetBaseException().Message);
            return null;
        }
    }

    public void ClearAll()
    {
        if (Directory.Exists(CachePath))
        {
            foreach (var directory in Directory.EnumerateDirectories(CachePath))
            {
                try { Directory.Delete(directory, true); } catch { }
            }
            foreach (var file in Directory.EnumerateFiles(CachePath, "*.png", SearchOption.TopDirectoryOnly))
            {
                try { File.Delete(file); } catch { }
            }
        }
        lock (sync) errors.Clear();
    }

    public IconCacheStatus GetStatus()
    {
        var count = Directory.Exists(CachePath)
            ? Directory.EnumerateFiles(CachePath, "*.png", SearchOption.AllDirectories).Count()
            : 0;
        IReadOnlyList<IconExtractionErrorRecord> snapshot;
        lock (sync) snapshot = errors.Values.OrderByDescending(item => item.Time).ToArray();
        return new IconCacheStatus(CachePath, count, snapshot.Count, snapshot);
    }

    public object OpenCacheFolder()
    {
        Directory.CreateDirectory(CachePath);
        _ = System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("explorer.exe", $"\"{CachePath}\"") { UseShellExecute = true });
        return new { message = "Opening the ATLAS Shell icon cache." };
    }

    private static IconSource? ResolveSource(string? rawSource)
    {
        if (string.IsNullOrWhiteSpace(rawSource)) return null;
        var value = Environment.ExpandEnvironmentVariables(rawSource.Trim());
        var index = 0;
        var comma = value.LastIndexOf(',');
        if (comma > 2 && int.TryParse(value[(comma + 1)..].Trim(), out var parsedIndex))
        {
            index = parsedIndex;
            value = value[..comma];
        }
        value = value.Trim().Trim('"');
        if (string.Equals(Path.GetExtension(value), ".lnk", StringComparison.OrdinalIgnoreCase) && File.Exists(value))
        {
            var link = ShellLinkResolver.Resolve(value);
            if (!string.IsNullOrWhiteSpace(link.IconPath)) return new IconSource(link.IconPath, link.IconIndex);
            if (!string.IsNullOrWhiteSpace(link.TargetPath)) return new IconSource(link.TargetPath, 0);
        }
        return new IconSource(value, index);
    }

    private static Bitmap? ExtractBestImage(IconSource? source, string? appUserModelId, int size)
    {
        if (source is not null && File.Exists(source.Path))
        {
            if (string.Equals(Path.GetExtension(source.Path), ".ico", StringComparison.OrdinalIgnoreCase))
            {
                using var icon = new Icon(source.Path, new Size(size, size));
                return icon.ToBitmap();
            }

            var handles = new IntPtr[1];
            var resourceIds = new uint[1];
            if (PrivateExtractIcons(source.Path, source.Index, size, size, handles, resourceIds, 1, 0) > 0 && handles[0] != IntPtr.Zero)
            {
                try
                {
                    using var icon = Icon.FromHandle(handles[0]);
                    return icon.ToBitmap();
                }
                finally
                {
                    DestroyIcon(handles[0]);
                }
            }

            using var associated = Icon.ExtractAssociatedIcon(source.Path);
            if (associated is not null) return associated.ToBitmap();
        }

        if (!string.IsNullOrWhiteSpace(appUserModelId)) return ExtractPackagedImage(appUserModelId, size);
        return null;
    }

    private static Bitmap? ExtractPackagedImage(string appUserModelId, int size)
    {
        var iid = typeof(IShellItemImageFactory).GUID;
        var result = SHCreateItemFromParsingName($"shell:AppsFolder\\{appUserModelId}", IntPtr.Zero, ref iid, out var factory);
        if (result != 0 || factory is null) return null;
        try
        {
            factory.GetImage(new NativeSize(size, size), ShellItemImageFlags.BiggerSizeOk | ShellItemImageFlags.IconOnly, out var bitmapHandle);
            if (bitmapHandle == IntPtr.Zero) return null;
            try
            {
                using var image = Image.FromHbitmap(bitmapHandle);
                return new Bitmap(image);
            }
            finally
            {
                DeleteObject(bitmapHandle);
            }
        }
        finally
        {
            Marshal.FinalReleaseComObject(factory);
        }
    }

    private static Bitmap PrepareImage(Image source)
    {
        var bitmap = new Bitmap(source.Width, source.Height, PixelFormat.Format32bppArgb);
        using (var graphics = Graphics.FromImage(bitmap))
        {
            graphics.Clear(Color.Transparent);
            graphics.CompositingMode = CompositingMode.SourceCopy;
            graphics.DrawImage(
                source,
                new Rectangle(0, 0, source.Width, source.Height),
                0,
                0,
                source.Width,
                source.Height,
                GraphicsUnit.Pixel);
        }
        RemoveEdgeConnectedBlackMatte(bitmap);
        return bitmap;
    }

    private static void RemoveEdgeConnectedBlackMatte(Bitmap bitmap)
    {
        if (bitmap.Width < 3 || bitmap.Height < 3) return;
        var bounds = new Rectangle(0, 0, bitmap.Width, bitmap.Height);
        var data = bitmap.LockBits(bounds, ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
        try
        {
            var rowLength = Math.Abs(data.Stride) / 4;
            var pixels = new int[rowLength * bitmap.Height];
            Marshal.Copy(data.Scan0, pixels, 0, pixels.Length);

            var minimumX = bitmap.Width;
            var minimumY = bitmap.Height;
            var maximumX = -1;
            var maximumY = -1;
            for (var y = 0; y < bitmap.Height; y++)
            {
                for (var x = 0; x < bitmap.Width; x++)
                {
                    if (((pixels[(y * rowLength) + x] >> 24) & 0xff) <= 8) continue;
                    minimumX = Math.Min(minimumX, x);
                    minimumY = Math.Min(minimumY, y);
                    maximumX = Math.Max(maximumX, x);
                    maximumY = Math.Max(maximumY, y);
                }
            }
            if (maximumX < minimumX || maximumY < minimumY) return;

            var contentWidth = maximumX - minimumX + 1;
            var contentHeight = maximumY - minimumY + 1;
            var edgeSamples = (contentWidth * 2) + (Math.Max(0, contentHeight - 2) * 2);
            var darkEdgeSamples = 0;
            for (var x = minimumX; x <= maximumX; x++)
            {
                if (IsOpaqueNeutralBlack(pixels[(minimumY * rowLength) + x])) darkEdgeSamples++;
                if (IsOpaqueNeutralBlack(pixels[(maximumY * rowLength) + x])) darkEdgeSamples++;
            }
            for (var y = minimumY + 1; y < maximumY; y++)
            {
                if (IsOpaqueNeutralBlack(pixels[(y * rowLength) + minimumX])) darkEdgeSamples++;
                if (IsOpaqueNeutralBlack(pixels[(y * rowLength) + maximumX])) darkEdgeSamples++;
            }

            var cornerMatches = 0;
            if (IsOpaqueNeutralBlack(pixels[(minimumY * rowLength) + minimumX])) cornerMatches++;
            if (IsOpaqueNeutralBlack(pixels[(minimumY * rowLength) + maximumX])) cornerMatches++;
            if (IsOpaqueNeutralBlack(pixels[(maximumY * rowLength) + minimumX])) cornerMatches++;
            if (IsOpaqueNeutralBlack(pixels[(maximumY * rowLength) + maximumX])) cornerMatches++;
            if (cornerMatches < 3 && darkEdgeSamples < edgeSamples * 0.45) return;

            var visited = new bool[bitmap.Width * bitmap.Height];
            var queue = new Queue<int>();
            void EnqueueIfMatte(int x, int y)
            {
                var compactIndex = (y * bitmap.Width) + x;
                if (visited[compactIndex] || !IsOpaqueNeutralBlack(pixels[(y * rowLength) + x])) return;
                visited[compactIndex] = true;
                queue.Enqueue(compactIndex);
            }

            for (var x = minimumX; x <= maximumX; x++)
            {
                EnqueueIfMatte(x, minimumY);
                EnqueueIfMatte(x, maximumY);
            }
            for (var y = minimumY + 1; y < maximumY; y++)
            {
                EnqueueIfMatte(minimumX, y);
                EnqueueIfMatte(maximumX, y);
            }

            while (queue.Count > 0)
            {
                var compactIndex = queue.Dequeue();
                var x = compactIndex % bitmap.Width;
                var y = compactIndex / bitmap.Width;
                pixels[(y * rowLength) + x] = 0;
                if (x > 0) EnqueueIfMatte(x - 1, y);
                if (x + 1 < bitmap.Width) EnqueueIfMatte(x + 1, y);
                if (y > 0) EnqueueIfMatte(x, y - 1);
                if (y + 1 < bitmap.Height) EnqueueIfMatte(x, y + 1);
            }

            Marshal.Copy(pixels, 0, data.Scan0, pixels.Length);
        }
        finally
        {
            bitmap.UnlockBits(data);
        }
    }

    private static bool IsOpaqueNeutralBlack(int pixel)
    {
        var alpha = (pixel >> 24) & 0xff;
        if (alpha < 200) return false;
        var red = (pixel >> 16) & 0xff;
        var green = (pixel >> 8) & 0xff;
        var blue = pixel & 0xff;
        var maximum = Math.Max(red, Math.Max(green, blue));
        var minimum = Math.Min(red, Math.Min(green, blue));
        return maximum <= 52 && maximum - minimum <= 20;
    }

    private static void SaveVariant(Image source, string destination, int size)
    {
        using var canvas = new Bitmap(size, size, PixelFormat.Format32bppArgb);
        using var graphics = Graphics.FromImage(canvas);
        graphics.Clear(Color.Transparent);
        graphics.CompositingMode = CompositingMode.SourceOver;
        graphics.CompositingQuality = CompositingQuality.HighQuality;
        graphics.InterpolationMode = size <= 32 ? InterpolationMode.HighQualityBicubic : InterpolationMode.HighQualityBicubic;
        graphics.PixelOffsetMode = PixelOffsetMode.HighQuality;
        graphics.SmoothingMode = SmoothingMode.HighQuality;
        var scale = Math.Min((double)size / source.Width, (double)size / source.Height);
        var width = Math.Max(1, (int)Math.Round(source.Width * scale));
        var height = Math.Max(1, (int)Math.Round(source.Height * scale));
        graphics.DrawImage(source, (size - width) / 2, (size - height) / 2, width, height);
        canvas.Save(destination, ImageFormat.Png);
    }

    private void RecordError(string identityKey, string source, string message)
    {
        lock (sync)
        {
            errors[$"{identityKey}|{source}"] = new IconExtractionErrorRecord(identityKey, source, message, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            while (errors.Count > 200) errors.Remove(errors.OrderBy(item => item.Value.Time).First().Key);
        }
    }

    private static string Hash(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant()[..32];
    private sealed record IconSource(string Path, int Index);

    [StructLayout(LayoutKind.Sequential)]
    private readonly struct NativeSize(int width, int height)
    {
        public readonly int Width = width;
        public readonly int Height = height;
    }

    [Flags]
    private enum ShellItemImageFlags
    {
        BiggerSizeOk = 0x1,
        IconOnly = 0x4
    }

    [ComImport, Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellItemImageFactory
    {
        void GetImage(NativeSize size, ShellItemImageFlags flags, out IntPtr bitmapHandle);
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    private static extern int SHCreateItemFromParsingName(string path, IntPtr bindContext, ref Guid riid, [MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory? factory);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern uint PrivateExtractIcons(string fileName, int iconIndex, int iconWidth, int iconHeight, IntPtr[] iconHandles, uint[] iconIds, uint iconCount, uint flags);
    [DllImport("user32.dll")] private static extern bool DestroyIcon(IntPtr iconHandle);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(IntPtr handle);
}
