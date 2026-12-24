// Console-free, per-user Windows startup helper. No model, Electron or GPU while waiting.
// Build locally from this source with the .NET Framework compiler (see src/startup.mjs).
using System;
using System.IO;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class WatchCodex {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr p);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(IntPtr p, uint flags, StringBuilder name, ref uint length);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
    static extern int GetPackageFamilyName(IntPtr p, ref uint length, StringBuilder name);

    static bool IsCodex(uint pid) {
        var p = OpenProcess(0x1000, false, pid);
        if (p == IntPtr.Zero) return false;
        try {
            uint size = 1024;
            var text = new StringBuilder((int)size);
            if (!QueryFullProcessImageName(p, 0, text, ref size)) return false;
            string file = Path.GetFileName(text.ToString());
            if (String.Equals(file, "Codex.exe", StringComparison.OrdinalIgnoreCase)) return true;
            if (!String.Equals(file, "ChatGPT.exe", StringComparison.OrdinalIgnoreCase)) return false;
            size = (uint)text.Capacity;
            text.Length = 0;
            return GetPackageFamilyName(p, ref size, text) == 0 &&
                String.Equals(text.ToString(), "OpenAI.Codex_2p2nqsd0c76g0", StringComparison.OrdinalIgnoreCase);
        } finally { CloseHandle(p); }
    }

    static int Main(string[] args) {
        try {
            if (args.Length != 1 || !Path.IsPathRooted(args[0])) return 2;
            string root = Path.GetFullPath(args[0]);
            string electron = Path.Combine(root, @"node_modules\electron\dist\electron.exe");
            string link = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "Niang Motion Lab.lnk");
            bool first;
            using (var single = new Mutex(true, @"Local\NiangMotionLab-WatchCodex", out first)) {
                if (!first) return 0;
                uint previous = 0;
                int ticks = 0;
                while (File.Exists(link) && File.Exists(electron) && File.Exists(Path.Combine(root, "src", "main.mjs"))) {
                    IntPtr w = GetForegroundWindow();
                    uint pid;
                    if (w != IntPtr.Zero && GetWindowThreadProcessId(w, out pid) != 0 &&
                        (pid != previous || ++ticks >= 15)) {
                        ticks = 0;
                        previous = pid;
                        if (IsCodex(pid) && w == GetForegroundWindow()) {
                            var start = new ProcessStartInfo(electron, ". --autostart") {
                                WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true
                            };
                            start.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
                            using (Process child = Process.Start(start)) { return child == null ? 3 : 0; }
                        }
                    }
                    Thread.Sleep(1000);
                }
            }
            return 0;
        } catch { return 1; } // Never interrupt sign-in with a missing project or runtime.
    }
}
