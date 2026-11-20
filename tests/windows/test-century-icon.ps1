param (
    [Parameter(Mandatory)][int] $CenturyProcessId,
    [Parameter(Mandatory)][string] $Executable,
    [Parameter(Mandatory)][string] $ReferenceIco
)
$ErrorActionPreference = 'Stop'
$app = Get-Process -Id $CenturyProcessId
if ($app.Path -ne (Resolve-Path -LiteralPath $Executable).Path -or -not $app.MainWindowHandle) {
    throw 'The process must own the specified Century executable and a native window.'
}
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;
public static class CenturyIconCheck {
    [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
    static extern uint ExtractIconEx(string file, int index, out IntPtr large, out IntPtr small, uint count);
    [DllImport("user32.dll")]
    static extern bool DestroyIcon(IntPtr icon);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    static extern IntPtr LoadImage(IntPtr instance, string file, uint type, int width, int height, uint flags);
    [DllImport("user32.dll")]
    static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr which, IntPtr arg, uint flags, uint ms, out IntPtr value);

    static void Match(string surface, IntPtr handle, string artwork) {
        if (handle == IntPtr.Zero) throw new Exception("Missing " + surface + " icon");
        using (var icon = Icon.FromHandle(handle))
        using (var actual = icon.ToBitmap()) {
            // Each ICO entry was rendered for its destination size. Ask Windows
            // to select that entry using the same decoder as the shell.
            var expectedHandle = LoadImage(IntPtr.Zero, artwork, 1, actual.Width, actual.Height, 0x10);
            if (expectedHandle == IntPtr.Zero) throw new Exception("Cannot load the reference icon");
            try {
                using (var expectedIcon = Icon.FromHandle(expectedHandle))
                using (var expected = expectedIcon.ToBitmap()) {
                    for (int y = 0; y < actual.Height; y++)
                        for (int x = 0; x < actual.Width; x++)
                            if (actual.GetPixel(x, y).ToArgb() != expected.GetPixel(x, y).ToArgb())
                                throw new Exception(surface + " icon differs from Century artwork at " + x + "," + y);
                    Console.WriteLine(surface + " icon matched at " + actual.Width + " px");
                }
            } finally { DestroyIcon(expectedHandle); }
        }
    }
    public static void Check(string exe, string artwork, IntPtr window) {
        IntPtr large, small;
        uint count = ExtractIconEx(exe, 0, out large, out small, 1);
        if (count == 0 || count == UInt32.MaxValue) throw new Exception("Missing Windows executable icon group");
        try {
            Match("Explorer large", large, artwork);
            Match("Explorer small", small, artwork);
        } finally {
            if (large != IntPtr.Zero) DestroyIcon(large);
            if (small != IntPtr.Zero) DestroyIcon(small);
        }
        // Tauri normally supplies the large-sized artwork as the window's
        // default icon. Windows can use it when no separate ICON_BIG is set.
        IntPtr running = IntPtr.Zero;
        foreach (int which in new int[] { 1, 2, 0 }) {
            SendMessageTimeout(window, 0x007f, new IntPtr(which), IntPtr.Zero, 2, 2000, out running);
            if (running != IntPtr.Zero) break;
        }
        Match("Running taskbar window", running, artwork);
    }
}
'@
[CenturyIconCheck]::Check($app.Path, (Resolve-Path -LiteralPath $ReferenceIco).Path, $app.MainWindowHandle)
