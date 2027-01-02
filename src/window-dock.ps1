# One pipe per BrowserWindow. EOF also releases the AppBar if Electron crashes.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class WidgetBar {
    [StructLayout(LayoutKind.Sequential)]
    struct Data {
        public uint size;
        public IntPtr hwnd;
        public uint callback, edge;
        public int left, top, right, bottom;
        public IntPtr param;
    }
    [DllImport("shell32.dll")]
    static extern UIntPtr SHAppBarMessage(uint message, ref Data data);
    [DllImport("user32.dll")]
    static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    static Data bar, last;
    static bool registered;
    const uint ABM_NEW = 0, ABM_REMOVE = 1, ABM_QUERYPOS = 2, ABM_SETPOS = 3;

    public static void Remove() {
        if (registered) SHAppBarMessage(ABM_REMOVE, ref bar);
        registered = false;
    }

    public static void Run() {
        SetThreadDpiAwarenessContext(new IntPtr(-4));
        string line;
        while ((line = Console.ReadLine()) != null) {
            var args = line.Split(' ');
            if (args[0] == "INIT") {
                bar.size = (uint)Marshal.SizeOf(typeof(Data));
                bar.hwnd = new IntPtr(long.Parse(args[1]));
                bar.callback = uint.Parse(args[2]);
                continue;
            }
            if (args[0] == "ABM_REMOVE") { Remove(); continue; }
            if (args[0] == "ABM_NEW") {
                bar.edge = uint.Parse(args[2]);
                bar.left = int.Parse(args[3]);
                bar.top = int.Parse(args[4]);
                bar.right = bar.left + int.Parse(args[5]);
                bar.bottom = bar.top + int.Parse(args[6]);
                registered = SHAppBarMessage(ABM_NEW, ref bar) != UIntPtr.Zero;
                if (!registered) throw new InvalidOperationException("ABM_NEW");
            }
            if (!registered) continue;
            Data pos = bar;
            int width = bar.right - bar.left;
            SHAppBarMessage(ABM_QUERYPOS, ref pos);
            if (pos.edge == 0) pos.right = pos.left + width;
            else pos.left = pos.right - width;
            // Some shells notify the sender too. Do not recursively set the same area.
            if (args[0] == "ABM_NEW" || pos.left != last.left || pos.top != last.top ||
                pos.right != last.right || pos.bottom != last.bottom) {
                SHAppBarMessage(ABM_SETPOS, ref pos);
                last = pos;
            }
            Console.WriteLine("{0} {1} {2} {3} {4}", args[1], pos.left, pos.top,
                pos.right - pos.left, pos.bottom - pos.top);
        }
    }
}
'@
try { [WidgetBar]::Run() } finally { [WidgetBar]::Remove() }
