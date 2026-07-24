using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace AtlasShell.WindowsHost.Services;

public sealed class GlobalShortcutService : IDisposable
{
    private const int WM_HOTKEY = 0x0312;
    private const uint MOD_ALT = 0x0001;
    private const uint MOD_CONTROL = 0x0002;
    private const uint MOD_SHIFT = 0x0004;

    private readonly Dictionary<int, string> actions = new()
    {
        [1] = "launcher",
        [2] = "switcher",
        [3] = "emergency"
    };
    private readonly Dictionary<string, bool> status = new(StringComparer.OrdinalIgnoreCase);
    private readonly ManualResetEventSlim ready = new(false);
    private readonly Thread thread;
    private ShortcutWindow? window;

    public event Action<string>? Triggered;
    public IReadOnlyDictionary<string, bool> Status => status;

    public GlobalShortcutService()
    {
        thread = new Thread(Run) { IsBackground = true, Name = "ATLAS Global Shortcuts" };
        thread.SetApartmentState(ApartmentState.STA);
    }

    public void Start()
    {
        thread.Start();
        ready.Wait(TimeSpan.FromSeconds(3));
    }

    private void Run()
    {
        window = new ShortcutWindow((id) =>
        {
            if (actions.TryGetValue(id, out var action)) Triggered?.Invoke(action);
        });
        status["launcher"] = RegisterHotKey(window.Handle, 1, MOD_CONTROL | MOD_ALT, (uint)Keys.Space);
        status["switcher"] = RegisterHotKey(window.Handle, 2, MOD_CONTROL | MOD_ALT, (uint)Keys.W);
        status["emergency"] = RegisterHotKey(window.Handle, 3, MOD_CONTROL | MOD_ALT | MOD_SHIFT, (uint)Keys.F12);
        ready.Set();
        Application.Run();
        foreach (var id in actions.Keys) UnregisterHotKey(window.Handle, id);
        window.ReleaseNativeHandle();
    }

    public void Dispose()
    {
        if (window is not null) window.BeginInvokeShutdown();
        if (thread.IsAlive) thread.Join(TimeSpan.FromSeconds(2));
        ready.Dispose();
    }

    private sealed class ShortcutWindow : NativeWindow
    {
        private readonly Action<int> callback;
        public ShortcutWindow(Action<int> callback)
        {
            this.callback = callback;
            CreateHandle(new CreateParams { Caption = "ATLAS Shell Shortcut Window" });
        }

        public void BeginInvokeShutdown() => PostMessage(Handle, 0x8001, IntPtr.Zero, IntPtr.Zero);
        public void ReleaseNativeHandle() => DestroyHandle();

        protected override void WndProc(ref Message message)
        {
            if (message.Msg == WM_HOTKEY) callback(message.WParam.ToInt32());
            if (message.Msg == 0x8001) Application.ExitThread();
            base.WndProc(ref message);
        }
    }

    [DllImport("user32.dll")] private static extern bool RegisterHotKey(IntPtr hwnd, int id, uint modifiers, uint virtualKey);
    [DllImport("user32.dll")] private static extern bool UnregisterHotKey(IntPtr hwnd, int id);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wParam, IntPtr lParam);
}
