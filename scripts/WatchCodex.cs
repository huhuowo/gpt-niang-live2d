// Console-free, per-user Windows startup helper. No model, Electron or GPU while waiting.
// Build locally from this source with the .NET Framework compiler (see src/startup.mjs).
using System;
using System.Collections.Generic;
using System.IO;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class WatchCodex {
    delegate bool VisitWindow(IntPtr window, IntPtr data);
    [StructLayout(LayoutKind.Sequential)]
    struct Rect { public int left, top, right, bottom; }
    [DllImport("user32.dll")] static extern bool EnumWindows(VisitWindow visit, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr w, uint which);
    [DllImport("user32.dll", ExactSpelling = true)] static extern int GetWindowLongW(IntPtr w, int index);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w, out Rect rect);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr w, uint attr, out int value, uint bytes);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr w, uint attr, out Rect rect, uint bytes);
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

    // Match the desktop host filter even when some other application is active.
    static bool IsMainWindow(IntPtr w) {
        if (!IsWindowVisible(w) || IsIconic(w) || GetWindow(w, 4) != IntPtr.Zero || // GW_OWNER
            (GetWindowLongW(w, -20) & 0x80) != 0) return false; // WS_EX_TOOLWINDOW
        int cloaked;
        if (DwmGetWindowAttribute(w, 14, out cloaked, 4) != 0 || cloaked != 0) return false;
        Rect rect;
        if (DwmGetWindowAttribute(w, 9, out rect, 16) != 0 && !GetWindowRect(w, out rect)) return false;
        return rect.right - rect.left >= 320 && rect.bottom - rect.top >= 240;
    }

    static bool HasCodexWindow(HashSet<uint> others) {
        bool found = false;
        EnumWindows(delegate(IntPtr w, IntPtr unused) {
            uint pid, current;
            if (GetWindowThreadProcessId(w, out pid) == 0 || others.Contains(pid) || !IsMainWindow(w)) return true;
            if (!IsCodex(pid)) {
                others.Add(pid);
                return true;
            }
            // Recheck ownership and visibility after the process query.
            found = GetWindowThreadProcessId(w, out current) != 0 && current == pid && IsMainWindow(w);
            return !found;
        }, IntPtr.Zero);
        return found;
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
                var others = new HashSet<uint>();
                int ticks = 0;
                while (File.Exists(link) && File.Exists(electron) && File.Exists(Path.Combine(root, "src", "main.mjs"))) {
                    // Cache negative identities only, expiring them in case Windows reuses a PID.
                    if (++ticks >= 15) { others.Clear(); ticks = 0; }
                    if (HasCodexWindow(others)) {
                        var start = new ProcessStartInfo(electron, ". --autostart") {
                            WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true
                        };
                        start.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
                        using (Process child = Process.Start(start)) { return child == null ? 3 : 0; }
                    }
                    Thread.Sleep(1000);
                }
            }
            return 0;
        } catch { return 1; } // Never interrupt sign-in with a missing project or runtime.
    }
}
