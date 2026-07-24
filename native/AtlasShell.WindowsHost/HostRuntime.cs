using System.Diagnostics;
using System.IO.Pipes;
using System.Reflection;
using System.Text;
using System.Text.Json;
using AtlasShell.WindowsHost.Protocol;
using AtlasShell.WindowsHost.Services;

namespace AtlasShell.WindowsHost;

public sealed class HostRuntime : IAsyncDisposable
{
    private readonly string pipeName;
    private readonly int parentProcessId;
    private readonly CancellationTokenSource shutdown = new();
    private readonly SemaphoreSlim writeLock = new(1, 1);
    private readonly SemaphoreSlim fileOperationLock = new(1, 1);
    private readonly IconCacheService icons;
    private readonly ApplicationDiscoveryService applications;
    private readonly TaskbarService taskbar = new();
    private readonly FileManagerService files;
    private readonly SystemControlService system = new();
    private readonly PowerService power = new();
    private readonly GlobalShortcutService shortcuts = new();
    private readonly WindowManagementService windows;
    private readonly BackgroundApplicationService backgroundApplications;
    private StreamWriter? writer;
    private string? lastError;

    public HostRuntime(string pipeName, int parentProcessId)
    {
        this.pipeName = pipeName;
        this.parentProcessId = parentProcessId;
        icons = new IconCacheService();
        applications = new ApplicationDiscoveryService(icons);
        files = new FileManagerService(icons);
        windows = new WindowManagementService(applications, icons, parentProcessId);
        backgroundApplications = new BackgroundApplicationService(applications, icons, files, parentProcessId);
        windows.Changed += snapshot => _ = SendEventAsync("windows.changed", snapshot);
        shortcuts.Triggered += action =>
        {
            if (action == "emergency") taskbar.Restore();
            _ = SendEventAsync("globalShortcut", new { action });
        };
    }

    public async Task RunAsync(bool restoreTaskbarOnStartup)
    {
        if (restoreTaskbarOnStartup) taskbar.Restore();
        shortcuts.Start();
        windows.Start();
        _ = MonitorParentAsync();

        while (!shutdown.IsCancellationRequested)
        {
            try
            {
                await using var pipe = new NamedPipeServerStream(
                    pipeName,
                    PipeDirection.InOut,
                    1,
                    PipeTransmissionMode.Byte,
                    PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                await pipe.WaitForConnectionAsync(shutdown.Token);
                using var reader = new StreamReader(pipe, new UTF8Encoding(false), false, 8192, leaveOpen: true);
                writer = new StreamWriter(pipe, new UTF8Encoding(false), 8192, leaveOpen: true) { AutoFlush = true };
                await SendEventAsync("host.ready", GetStatus());

                while (pipe.IsConnected && !shutdown.IsCancellationRequested)
                {
                    var line = await reader.ReadLineAsync(shutdown.Token);
                    if (line is null) break;
                    if (IsLongRunningFileRequest(line)) _ = HandleLineAsync(line);
                    else await HandleLineAsync(line);
                }
            }
            catch (OperationCanceledException) when (shutdown.IsCancellationRequested) { }
            catch (Exception error)
            {
                lastError = error.Message;
                await Task.Delay(350, shutdown.Token).ContinueWith(_ => { }, TaskScheduler.Default);
            }
            finally
            {
                writer = null;
            }
        }

        taskbar.Restore();
    }

    private async Task HandleLineAsync(string line)
    {
        HostRequest? request = null;
        try
        {
            request = JsonSerializer.Deserialize<HostRequest>(line, JsonDefaults.Options)
                ?? throw new InvalidOperationException("Request envelope is invalid.");
            var result = await DispatchAsync(request.Command, request.Payload);
            await SendAsync(new HostResponse(request.Id, true, result));
        }
        catch (Exception error)
        {
            lastError = error.GetBaseException().Message;
            await SendAsync(new HostResponse(request?.Id ?? "unknown", false, null, lastError));
        }
    }

    private async Task<object?> DispatchAsync(string command, JsonElement payload)
    {
        return command switch
        {
            "host.status" => GetStatus(),
            "host.shutdown" => await RequestShutdownAsync(),
            "apps.discover" => await applications.DiscoverAsync(shutdown.Token),
            "apps.list" => applications.Applications,
            "apps.registerManual" => RegisterManual(JsonDefaults.Read<RegisterManualApplicationPayload>(payload)),
            "apps.launch" => applications.Launch(JsonDefaults.Read<LaunchApplicationPayload>(payload).ApplicationId),
            "windows.list" => windows.Windows,
            "windows.action" => WindowAction(JsonDefaults.Read<WindowActionPayload>(payload)),
            "windows.refresh" => RefreshWindows(),
            "background.list" => backgroundApplications.Capture(windows.Windows),
            "background.action" => BackgroundAction(JsonDefaults.Read<BackgroundActionPayload>(payload)),
            "icons.status" => icons.GetStatus(),
            "icons.rebuild" => RebuildIcons(JsonDefaults.Read<RebuildIconsPayload>(payload)),
            "icons.openCache" => icons.OpenCacheFolder(),
            "identity.diagnostics" => new { unresolvedIdentities = windows.UnresolvedIdentities },
            "taskbar.set" => TaskbarAction(JsonDefaults.Read<TaskbarPayload>(payload)),
            "taskbar.restore" => new { restored = taskbar.Restore(), message = "Windows taskbar restore requested." },
            "taskbar.showDesktop" => new { broughtForward = taskbar.BringDesktopForward(), message = "Windows desktop foreground requested." },
            "files.home" => files.GetHome(),
            "files.drives" => files.GetDrives(),
            "files.list" => ListFiles(JsonDefaults.Read<ListFilesPayload>(payload)),
            "files.open" => files.Open(JsonDefaults.Read<FilePathPayload>(payload).Path),
            "files.openInExplorer" => files.OpenInExplorer(JsonDefaults.Read<FilePathPayload>(payload).Path),
            "files.properties" => files.Properties(JsonDefaults.Read<FilePathPayload>(payload).Path),
            "files.createFolder" => CreateFolder(JsonDefaults.Read<FileCreatePayload>(payload)),
            "files.rename" => Rename(JsonDefaults.Read<FilePairPayload>(payload)),
            "files.copy" => await RunFileOperationAsync(command, () => Copy(JsonDefaults.Read<FilePairPayload>(payload))),
            "files.move" => await RunFileOperationAsync(command, () => Move(JsonDefaults.Read<FilePairPayload>(payload))),
            "files.duplicate" => await RunFileOperationAsync(command, () => files.Duplicate(JsonDefaults.Read<FilePathPayload>(payload).Path)),
            "files.delete" => await RunFileOperationAsync(command, () => Delete(JsonDefaults.Read<FileDeletePayload>(payload))),
            "system.snapshot" => system.GetSnapshot(),
            "system.setVolume" => system.SetVolume(JsonDefaults.Read<SetVolumePayload>(payload).Volume),
            "system.setMute" => system.SetMute(JsonDefaults.Read<SetMutePayload>(payload).Muted),
            "system.setAudioDevice" => system.SetDefaultAudioDevice(JsonDefaults.Read<SetAudioDevicePayload>(payload).DeviceId),
            "system.mediaControl" => system.MediaControl(JsonDefaults.Read<MediaControlPayload>(payload).Action),
            "system.openNotificationCenter" => system.OpenNotificationCenter(),
            "system.openSettings" => system.OpenSettings(JsonDefaults.Read<SettingsPayload>(payload).Destination),
            "system.openTool" => system.OpenTool(JsonDefaults.Read<OpenToolPayload>(payload).Tool),
            "power.execute" => power.Execute(JsonDefaults.Read<PowerPayload>(payload).Action),
            _ => throw new InvalidOperationException("Command is not in the native host allowlist.")
        };
    }

    private object GetStatus() => new HostStatus(
        Assembly.GetExecutingAssembly().GetName().Version?.ToString() ?? "0.2.0",
        Environment.Version.ToString(),
        "current-user-only",
        applications.Applications.Count,
        windows.Windows.Count,
        taskbar.HiddenByHost,
        shortcuts.Status,
        lastError);

    private object RegisterManual(RegisterManualApplicationPayload payload) => applications.RegisterManual(payload.DisplayName, payload.ExecutablePath);
    private object WindowAction(WindowActionPayload payload) => windows.Perform(payload.Handle, payload.Action);
    private object BackgroundAction(BackgroundActionPayload payload) => backgroundApplications.Perform(payload.ApplicationId, payload.Action);
    private object RefreshWindows() { windows.Refresh(); return windows.Windows; }
    private object RebuildIcons(RebuildIconsPayload payload)
    {
        var updatedApplications = applications.RebuildIcons(payload.Mode);
        windows.Refresh();
        return new
        {
            message = payload.Mode == "all" ? "All application icons were rebuilt." : "Missing application icons were rebuilt.",
            applications = updatedApplications,
            status = icons.GetStatus()
        };
    }
    private object TaskbarAction(TaskbarPayload payload) => taskbar.SetHidden(payload.Hide);
    private object ListFiles(ListFilesPayload payload) => files.List(payload.Path, payload.IncludeHidden);
    private object CreateFolder(FileCreatePayload payload) => files.CreateFolder(payload.ParentPath, payload.Name);
    private object Rename(FilePairPayload payload) => files.Rename(payload.Source, payload.Destination);
    private object Copy(FilePairPayload payload) => files.Copy(payload.Source, payload.Destination);
    private object Move(FilePairPayload payload) => files.Move(payload.Source, payload.Destination);
    private object Delete(FileDeletePayload payload) => files.Delete(payload.Paths, payload.Permanent);

    private static bool IsLongRunningFileRequest(string line)
    {
        try
        {
            var request = JsonSerializer.Deserialize<HostRequest>(line, JsonDefaults.Options);
            return request?.Command is "files.copy" or "files.move" or "files.duplicate" or "files.delete";
        }
        catch
        {
            return false;
        }
    }

    private async Task<object> RunFileOperationAsync(string command, Func<object> operation)
    {
        await fileOperationLock.WaitAsync(shutdown.Token);
        try
        {
            await SendEventAsync("files.progress", new { command, state = "running", message = "File operation in progress..." });
            var result = await Task.Run(operation, shutdown.Token);
            await SendEventAsync("files.progress", new { command, state = "completed", message = "File operation completed." });
            return result;
        }
        catch (Exception error)
        {
            await SendEventAsync("files.progress", new { command, state = "failed", message = error.GetBaseException().Message });
            throw;
        }
        finally
        {
            fileOperationLock.Release();
        }
    }

    private async Task<object> RequestShutdownAsync()
    {
        await fileOperationLock.WaitAsync();
        fileOperationLock.Release();
        taskbar.Restore();
        shutdown.Cancel();
        return new { message = "Native host shutdown requested." };
    }

    private async Task SendEventAsync(string eventName, object payload)
    {
        try { await SendAsync(new HostEvent(eventName, payload)); }
        catch { }
    }

    private async Task SendAsync(object message)
    {
        var currentWriter = writer;
        if (currentWriter is null) return;
        var json = JsonSerializer.Serialize(message, JsonDefaults.Options);
        await writeLock.WaitAsync();
        try { await currentWriter.WriteLineAsync(json); }
        finally { writeLock.Release(); }
    }

    private async Task MonitorParentAsync()
    {
        if (parentProcessId <= 0) return;
        try
        {
            using var process = Process.GetProcessById(parentProcessId);
            await process.WaitForExitAsync(shutdown.Token);
            taskbar.Restore();
            shutdown.Cancel();
        }
        catch (ArgumentException)
        {
            taskbar.Restore();
            shutdown.Cancel();
        }
        catch (OperationCanceledException) { }
    }

    public async ValueTask DisposeAsync()
    {
        shutdown.Cancel();
        taskbar.Restore();
        windows.Dispose();
        shortcuts.Dispose();
        writeLock.Dispose();
        shutdown.Dispose();
        await Task.CompletedTask;
    }
}
