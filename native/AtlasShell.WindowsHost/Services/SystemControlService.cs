using System.Net.NetworkInformation;
using System.Diagnostics;
using System.Runtime.InteropServices;
using AtlasShell.WindowsHost.Protocol;
using Microsoft.Win32;

namespace AtlasShell.WindowsHost.Services;

public sealed class SystemControlService
{
    private const uint DEVICE_STATE_ACTIVE = 0x00000001;
    private readonly object cpuLock = new();
    private ulong previousIdle;
    private ulong previousKernel;
    private ulong previousUser;

    public SystemSnapshot GetSnapshot()
    {
        var endpoint = GetDefaultEndpoint();
        var endpointVolumeGuid = typeof(IAudioEndpointVolume).GUID;
        endpoint.Activate(ref endpointVolumeGuid, 23, IntPtr.Zero, out var volumeObject);
        var volume = (IAudioEndpointVolume)volumeObject;
        volume.GetMasterVolumeLevelScalar(out var level);
        volume.GetMute(out var muted);
        var devices = GetAudioDevices(endpoint);
        var batteryPercent = default(int?);
        var onAcPower = true;
        if (GetSystemPowerStatus(out var power))
        {
            onAcPower = power.ACLineStatus == 1;
            if (power.BatteryLifePercent <= 100) batteryPercent = power.BatteryLifePercent;
        }
        var network = NetworkInterface.GetIsNetworkAvailable();
        var activeNetwork = NetworkInterface.GetAllNetworkInterfaces()
            .FirstOrDefault(adapter => adapter.OperationalStatus == OperationalStatus.Up && adapter.NetworkInterfaceType != NetworkInterfaceType.Loopback);
        var memory = ReadMemory();
        var drive = ReadSystemDrive();
        return new SystemSnapshot(level, muted, devices, batteryPercent, onAcPower,
            network ? "connected" : "disconnected", activeNetwork?.Name, false, false,
            ReadCpuPercent(), memory.Used, memory.Total, drive.Available, drive.Total,
            ReadProcessCount(), Environment.TickCount64 / 1000);
    }

    public object SetVolume(double value)
    {
        var safe = Math.Clamp(value, 0, 1);
        var endpoint = GetDefaultEndpoint();
        var endpointVolumeGuid = typeof(IAudioEndpointVolume).GUID;
        endpoint.Activate(ref endpointVolumeGuid, 23, IntPtr.Zero, out var volumeObject);
        var volume = (IAudioEndpointVolume)volumeObject;
        var context = Guid.Empty;
        var result = volume.SetMasterVolumeLevelScalar((float)safe, ref context);
        if (result != 0) Marshal.ThrowExceptionForHR(result);
        return new { message = $"Volume set to {Math.Round(safe * 100)}%.", volume = safe };
    }

    public object SetMute(bool muted)
    {
        var endpoint = GetDefaultEndpoint();
        var endpointVolumeGuid = typeof(IAudioEndpointVolume).GUID;
        endpoint.Activate(ref endpointVolumeGuid, 23, IntPtr.Zero, out var volumeObject);
        var volume = (IAudioEndpointVolume)volumeObject;
        var context = Guid.Empty;
        var result = volume.SetMute(muted, ref context);
        if (result != 0) Marshal.ThrowExceptionForHR(result);
        return new { message = muted ? "Audio muted." : "Audio unmuted.", muted };
    }

    public object SetDefaultAudioDevice(string deviceId)
    {
        if (string.IsNullOrWhiteSpace(deviceId) || deviceId.Length > 512) throw new ArgumentException("Audio device identity is invalid.");
        if (!GetSnapshot().AudioDevices.Any(device => string.Equals(device.Id, deviceId, StringComparison.OrdinalIgnoreCase)))
            throw new InvalidOperationException("The selected audio output is no longer active.");
        var policyDeviceId = deviceId.StartsWith("{0.", StringComparison.OrdinalIgnoreCase)
            ? deviceId
            : $"{{0.0.0.00000000}}.{deviceId}";
        var policy = (IPolicyConfig)new PolicyConfigClient();
        foreach (var role in new[] { ERole.Console, ERole.Multimedia, ERole.Communications })
        {
            var result = policy.SetDefaultEndpoint(policyDeviceId, role);
            if (result != 0) Marshal.ThrowExceptionForHR(result);
        }
        return new { message = "Default audio output changed.", deviceId };
    }

    public object MediaControl(string action)
    {
        var keys = new Dictionary<string, byte>(StringComparer.OrdinalIgnoreCase)
        {
            ["previous"] = 0xB1,
            ["playPause"] = 0xB3,
            ["next"] = 0xB0
        };
        if (!keys.TryGetValue(action, out var key)) throw new ArgumentException("Media action is not allowlisted.");
        keybd_event(key, 0, 0, UIntPtr.Zero);
        keybd_event(key, 0, 2, UIntPtr.Zero);
        return new { message = action == "playPause" ? "Media play/pause sent." : $"Media {action} sent.", action };
    }

    public object OpenNotificationCenter()
    {
        const byte windowsKey = 0x5B;
        const byte nKey = 0x4E;
        keybd_event(windowsKey, 0, 0, UIntPtr.Zero);
        keybd_event(nKey, 0, 0, UIntPtr.Zero);
        keybd_event(nKey, 0, 2, UIntPtr.Zero);
        keybd_event(windowsKey, 0, 2, UIntPtr.Zero);
        return new { message = "Windows Notification Center opened." };
    }

    public object OpenSettings(string destination)
    {
        var allowlist = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            ["sound"] = "ms-settings:sound",
            ["display"] = "ms-settings:display",
            ["network"] = "ms-settings:network-status",
            ["bluetooth"] = "ms-settings:bluetooth",
            ["power"] = "ms-settings:powersleep",
            ["apps"] = "ms-settings:appsfeatures"
        };
        if (!allowlist.TryGetValue(destination, out var uri)) throw new ArgumentException("Windows settings destination is not allowlisted.");
        System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(uri) { UseShellExecute = true });
        return new { message = $"Opening Windows {destination} settings.", destination };
    }

    public object OpenTool(string tool)
    {
        var tools = new Dictionary<string, (string Target, string Message)>(StringComparer.OrdinalIgnoreCase)
        {
            ["fileExplorer"] = ("explorer.exe", "Opening Windows File Explorer."),
            ["taskManager"] = ("taskmgr.exe", "Opening Task Manager."),
            ["controlPanel"] = ("control.exe", "Opening Control Panel."),
            ["startupApps"] = ("ms-settings:startupapps", "Opening Startup Apps settings."),
            ["storage"] = ("ms-settings:storagesense", "Opening Windows Storage settings.")
        };
        if (!tools.TryGetValue(tool, out var selected))
            throw new ArgumentException("The Windows tool is not in the allowlist.");
        _ = Process.Start(new ProcessStartInfo(selected.Target) { UseShellExecute = true })
            ?? throw new InvalidOperationException("Windows did not start the selected tool.");
        return new { message = selected.Message, tool };
    }

    private double ReadCpuPercent()
    {
        if (!GetSystemTimes(out var idleTime, out var kernelTime, out var userTime)) return 0;
        var idle = ToUInt64(idleTime);
        var kernel = ToUInt64(kernelTime);
        var user = ToUInt64(userTime);
        lock (cpuLock)
        {
            if (previousKernel == 0 && previousUser == 0)
            {
                previousIdle = idle;
                previousKernel = kernel;
                previousUser = user;
                return 0;
            }
            var idleDelta = idle - previousIdle;
            var kernelDelta = kernel - previousKernel;
            var userDelta = user - previousUser;
            previousIdle = idle;
            previousKernel = kernel;
            previousUser = user;
            var total = kernelDelta + userDelta;
            return total == 0 ? 0 : Math.Round(Math.Clamp((total - idleDelta) * 100d / total, 0, 100), 1);
        }
    }

    private static (long Used, long Total) ReadMemory()
    {
        var status = new MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<MEMORYSTATUSEX>() };
        if (!GlobalMemoryStatusEx(ref status)) return (0, 0);
        var total = (long)Math.Min(status.ullTotalPhys, long.MaxValue);
        var available = (long)Math.Min(status.ullAvailPhys, long.MaxValue);
        return (Math.Max(0, total - available), total);
    }

    private static (long? Available, long? Total) ReadSystemDrive()
    {
        try
        {
            var root = Path.GetPathRoot(Environment.SystemDirectory);
            if (string.IsNullOrWhiteSpace(root)) return (null, null);
            var drive = new DriveInfo(root);
            return drive.IsReady ? (drive.AvailableFreeSpace, drive.TotalSize) : (null, null);
        }
        catch { return (null, null); }
    }

    private static int ReadProcessCount()
    {
        var processes = Process.GetProcesses();
        try { return processes.Length; }
        finally { foreach (var process in processes) process.Dispose(); }
    }

    private static ulong ToUInt64(FILETIME value) => ((ulong)value.dwHighDateTime << 32) | value.dwLowDateTime;

    private IMMDevice GetDefaultEndpoint()
    {
        var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        var result = enumerator.GetDefaultAudioEndpoint(EDataFlow.Render, ERole.Multimedia, out var endpoint);
        if (result != 0) Marshal.ThrowExceptionForHR(result);
        return endpoint;
    }

    private static IReadOnlyList<AudioDeviceRecord> GetAudioDevices(IMMDevice defaultEndpoint)
    {
        var defaultId = ReadDeviceId(defaultEndpoint);
        var devices = new List<AudioDeviceRecord>();
        try
        {
            using var root = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\MMDevices\Audio\Render");
            if (root is not null)
            {
                foreach (var id in root.GetSubKeyNames())
                {
                    using var endpoint = root.OpenSubKey(id);
                    var state = endpoint?.GetValue("DeviceState");
                    if (state is int stateValue && (stateValue & DEVICE_STATE_ACTIVE) == 0) continue;
                    using var properties = endpoint?.OpenSubKey("Properties");
                    var name = properties?.GetValue("{a45c254e-df1c-4efd-8020-67d146a850e0},14") as string;
                    if (string.IsNullOrWhiteSpace(name))
                        name = properties?.GetValue("{b3f8fa53-0004-438e-9003-51a46e139bfc},6") as string;
                    devices.Add(new AudioDeviceRecord(id, string.IsNullOrWhiteSpace(name) ? "Audio output" : name,
                        AudioEndpointIdentity(id) == AudioEndpointIdentity(defaultId)));
                }
            }
        }
        catch { }
        if (devices.All(device => !device.IsDefault))
            devices.Insert(0, new AudioDeviceRecord(defaultId.TrimEnd('\0'), ReadFriendlyName(defaultEndpoint) ?? "Default audio output", true));
        return devices;
    }

    private static string ReadDeviceId(IMMDevice device)
    {
        var result = device.GetId(out var pointer);
        if (result != 0) Marshal.ThrowExceptionForHR(result);
        try { return Marshal.PtrToStringUni(pointer) ?? throw new InvalidOperationException("Windows returned an empty audio endpoint identity."); }
        finally { Marshal.FreeCoTaskMem(pointer); }
    }

    private static string AudioEndpointIdentity(string value)
    {
        var normalized = value.Trim().TrimEnd('\0').ToLowerInvariant();
        var guidStart = normalized.LastIndexOf('{');
        return guidStart >= 0 ? normalized[guidStart..] : normalized;
    }

    private static string? ReadFriendlyName(IMMDevice device)
    {
        device.OpenPropertyStore(0, out var store);
        var key = new PROPERTYKEY { fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), pid = 14 };
        store.GetValue(ref key, out var value);
        try { return value.GetString(); }
        finally { PropVariantClear(ref value); }
    }

    private enum EDataFlow { Render, Capture, All }
    private enum ERole { Console, Multimedia, Communications }

    [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
    private class MMDeviceEnumerator { }

    [ComImport, Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9")]
    private class PolicyConfigClient { }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("A95664D2-9614-4F35-A746-DE8DB63617E6")]
    private interface IMMDeviceEnumerator
    {
        [PreserveSig]
        int EnumAudioEndpoints(EDataFlow dataFlow, uint stateMask, out IMMDeviceCollection devices);
        [PreserveSig]
        int GetDefaultAudioEndpoint(EDataFlow dataFlow, ERole role, out IMMDevice endpoint);
        [PreserveSig]
        int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IMMDevice device);
        [PreserveSig]
        int RegisterEndpointNotificationCallback(IntPtr client);
        [PreserveSig]
        int UnregisterEndpointNotificationCallback(IntPtr client);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("0BD7A1BE-7A1A-44DB-8397-C0A4A26A2639")]
    private interface IMMDeviceCollection
    {
        [PreserveSig]
        int GetCount(out uint count);
        [PreserveSig]
        int Item(uint index, out IMMDevice device);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("D666063F-1587-4E43-81F1-B948E807363F")]
    private interface IMMDevice
    {
        [PreserveSig]
        int Activate(ref Guid interfaceId, uint classContext, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object instance);
        [PreserveSig]
        int OpenPropertyStore(uint access, out IPropertyStore properties);
        [PreserveSig]
        int GetId(out IntPtr id);
        [PreserveSig]
        int GetState(out uint state);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    private interface IPropertyStore
    {
        [PreserveSig]
        int GetCount(out uint count);
        [PreserveSig]
        int GetAt(uint index, out PROPERTYKEY key);
        [PreserveSig]
        int GetValue(ref PROPERTYKEY key, out PROPVARIANT value);
        [PreserveSig]
        int SetValue(ref PROPERTYKEY key, ref PROPVARIANT value);
        [PreserveSig]
        int Commit();
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("5CDF2C82-841E-4546-9722-0CF74078229A")]
    private interface IAudioEndpointVolume
    {
        [PreserveSig]
        int RegisterControlChangeNotify(IntPtr notify);
        [PreserveSig]
        int UnregisterControlChangeNotify(IntPtr notify);
        [PreserveSig]
        int GetChannelCount(out uint count);
        [PreserveSig]
        int SetMasterVolumeLevel(float level, ref Guid context);
        [PreserveSig]
        int SetMasterVolumeLevelScalar(float level, ref Guid context);
        [PreserveSig]
        int GetMasterVolumeLevel(out float level);
        [PreserveSig]
        int GetMasterVolumeLevelScalar(out float level);
        [PreserveSig]
        int SetChannelVolumeLevel(uint channel, float level, ref Guid context);
        [PreserveSig]
        int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
        [PreserveSig]
        int GetChannelVolumeLevel(uint channel, out float level);
        [PreserveSig]
        int GetChannelVolumeLevelScalar(uint channel, out float level);
        [PreserveSig]
        int SetMute([MarshalAs(UnmanagedType.Bool)] bool muted, ref Guid context);
        [PreserveSig]
        int GetMute([MarshalAs(UnmanagedType.Bool)] out bool muted);
        [PreserveSig]
        int GetVolumeStepInfo(out uint step, out uint stepCount);
        [PreserveSig]
        int VolumeStepUp(ref Guid context);
        [PreserveSig]
        int VolumeStepDown(ref Guid context);
        [PreserveSig]
        int QueryHardwareSupport(out uint mask);
        [PreserveSig]
        int GetVolumeRange(out float min, out float max, out float increment);
    }

    [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("F8679F50-850A-41CF-9C72-430F290290C8")]
    private interface IPolicyConfig
    {
        [PreserveSig]
        int GetMixFormat([MarshalAs(UnmanagedType.LPWStr)] string deviceId, out IntPtr format);
        [PreserveSig]
        int GetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string deviceId, int defaultFormat, out IntPtr format);
        [PreserveSig]
        int ResetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string deviceId);
        [PreserveSig]
        int SetDeviceFormat([MarshalAs(UnmanagedType.LPWStr)] string deviceId, IntPtr endpointFormat, IntPtr mixFormat);
        [PreserveSig]
        int GetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string deviceId, int defaultPeriod, out long period, out long minimumPeriod);
        [PreserveSig]
        int SetProcessingPeriod([MarshalAs(UnmanagedType.LPWStr)] string deviceId, ref long period);
        [PreserveSig]
        int GetShareMode([MarshalAs(UnmanagedType.LPWStr)] string deviceId, out IntPtr mode);
        [PreserveSig]
        int SetShareMode([MarshalAs(UnmanagedType.LPWStr)] string deviceId, IntPtr mode);
        [PreserveSig]
        int GetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string deviceId, ref PROPERTYKEY key, out PROPVARIANT value);
        [PreserveSig]
        int SetPropertyValue([MarshalAs(UnmanagedType.LPWStr)] string deviceId, ref PROPERTYKEY key, ref PROPVARIANT value);
        [PreserveSig]
        int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string deviceId, ERole role);
        [PreserveSig]
        int SetEndpointVisibility([MarshalAs(UnmanagedType.LPWStr)] string deviceId, int visible);
    }

    [StructLayout(LayoutKind.Sequential)] private struct PROPERTYKEY { public Guid fmtid; public uint pid; }
    [StructLayout(LayoutKind.Sequential)]
    private struct FILETIME { public uint dwLowDateTime; public uint dwHighDateTime; }
    [StructLayout(LayoutKind.Sequential)]
    private struct MEMORYSTATUSEX
    {
        public uint dwLength;
        public uint dwMemoryLoad;
        public ulong ullTotalPhys;
        public ulong ullAvailPhys;
        public ulong ullTotalPageFile;
        public ulong ullAvailPageFile;
        public ulong ullTotalVirtual;
        public ulong ullAvailVirtual;
        public ulong ullAvailExtendedVirtual;
    }
    [StructLayout(LayoutKind.Explicit)]
    private struct PROPVARIANT
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(8)] public IntPtr pointerValue;
        public string? GetString() => vt == 31 && pointerValue != IntPtr.Zero ? Marshal.PtrToStringUni(pointerValue) : null;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct SYSTEM_POWER_STATUS
    {
        public byte ACLineStatus;
        public byte BatteryFlag;
        public byte BatteryLifePercent;
        public byte SystemStatusFlag;
        public uint BatteryLifeTime;
        public uint BatteryFullLifeTime;
    }

    [DllImport("ole32.dll")] private static extern int PropVariantClear(ref PROPVARIANT value);
    [DllImport("kernel32.dll")] private static extern bool GetSystemPowerStatus(out SYSTEM_POWER_STATUS status);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GetSystemTimes(out FILETIME idleTime, out FILETIME kernelTime, out FILETIME userTime);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX status);
    [DllImport("user32.dll")] private static extern void keybd_event(byte virtualKey, byte scanCode, uint flags, UIntPtr extraInfo);
}
