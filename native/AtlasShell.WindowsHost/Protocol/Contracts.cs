using System.Text.Json;
using System.Text.Json.Serialization;

namespace AtlasShell.WindowsHost.Protocol;

public sealed record HostRequest(string Id, string Command, JsonElement Payload);

public sealed record HostResponse(string Id, bool Ok, object? Result = null, string? Error = null);

public sealed record HostEvent(string Event, object Payload);

public static class JsonDefaults
{
    public static readonly JsonSerializerOptions Options = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    public static T Read<T>(JsonElement payload) where T : class =>
        payload.Deserialize<T>(Options) ?? throw new InvalidOperationException("Request payload is missing or invalid.");
}

public sealed record AppRecord(
    string Id,
    string IdentityKey,
    string DisplayName,
    string TargetType,
    string LaunchPath,
    string? ExecutablePath,
    string? Arguments,
    string? WorkingDirectory,
    string? IconSource,
    string? IconDataUrl,
    string? AppUserModelId,
    string Source,
    bool Available);

public sealed record NativeWindowRecord(
    string Handle,
    int ProcessId,
    string? ExecutablePath,
    string Title,
    string ApplicationName,
    string? ApplicationId,
    string? IdentityKey,
    string? IconDataUrl,
    bool Minimized,
    bool Foreground,
    string Monitor,
    bool Visible);

public sealed record BackgroundApplicationRecord(
    string Id,
    string IdentityKey,
    string DisplayName,
    IReadOnlyList<string> Categories,
    string? IconDataUrl,
    int ProcessCount,
    string BackgroundStatus,
    string TrayStatus,
    string StartupStatus,
    string? ExecutablePath,
    string? Publisher,
    bool CanOpen,
    bool CanClose,
    bool CanTerminate,
    bool CanOpenLocation,
    bool CanOpenProperties,
    bool CanDisableStartup,
    bool Protected);

public sealed record BackgroundApplicationsSnapshot(
    IReadOnlyList<BackgroundApplicationRecord> Applications,
    bool TrayEnumerationAvailable,
    long CapturedAt);

public sealed record IconExtractionErrorRecord(
    string IdentityKey,
    string Source,
    string Message,
    long Time);

public sealed record IconCacheStatus(
    string CachePath,
    int CachedVariantCount,
    int ExtractionErrorCount,
    IReadOnlyList<IconExtractionErrorRecord> ExtractionErrors);

public sealed record DriveRecord(string Name, string RootPath, string DriveType, long? AvailableBytes, long? TotalBytes);

public sealed record FileEntryRecord(
    string Name,
    string FullPath,
    bool IsDirectory,
    long Size,
    long ModifiedAt,
    string Extension,
    bool Hidden,
    string? IconDataUrl);

public sealed record AudioDeviceRecord(string Id, string Name, bool IsDefault);

public sealed record SystemSnapshot(
    double Volume,
    bool Muted,
    IReadOnlyList<AudioDeviceRecord> AudioDevices,
    int? BatteryPercent,
    bool OnAcPower,
    string NetworkStatus,
    string? NetworkName,
    bool BrightnessSupported,
    bool BluetoothSupported,
    double CpuPercent,
    long MemoryUsedBytes,
    long MemoryTotalBytes,
    long? SystemDriveAvailableBytes,
    long? SystemDriveTotalBytes,
    int ProcessCount,
    long UptimeSeconds);

public sealed record HostStatus(
    string Version,
    string Runtime,
    string PipeSecurity,
    int ApplicationCount,
    int WindowCount,
    bool TaskbarHidden,
    IReadOnlyDictionary<string, bool> GlobalShortcuts,
    string? LastError);

public sealed record LaunchApplicationPayload(string ApplicationId);
public sealed record RegisterManualApplicationPayload(string DisplayName, string ExecutablePath);
public sealed record WindowActionPayload(string Handle, string Action);
public sealed record TaskbarPayload(bool Hide);
public sealed record ListFilesPayload(string Path, bool IncludeHidden);
public sealed record FilePathPayload(string Path);
public sealed record FilePairPayload(string Source, string Destination);
public sealed record FileDeletePayload(IReadOnlyList<string> Paths, bool Permanent);
public sealed record FileCreatePayload(string ParentPath, string Name);
public sealed record SetVolumePayload(double Volume);
public sealed record SetMutePayload(bool Muted);
public sealed record SetAudioDevicePayload(string DeviceId);
public sealed record MediaControlPayload(string Action);
public sealed record SettingsPayload(string Destination);
public sealed record OpenToolPayload(string Tool);
public sealed record PowerPayload(string Action);
public sealed record BackgroundActionPayload(string ApplicationId, string Action);
public sealed record RebuildIconsPayload(string Mode);
