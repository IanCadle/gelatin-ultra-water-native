using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;

[assembly: AssemblyTitle("Ultra Water")]
[assembly: AssemblyProduct("Ultra Water")]
[assembly: AssemblyVersion("1.0.0.0")]

// Build as a Windows application so Explorer never opens a console. The
// bundled runtime owns the Win32 surface and stays alive until the scene exits.
internal static class Launcher
{
    [DllImport("kernel32.dll")]
    private static extern bool AttachConsole(uint processId);

    [DllImport("kernel32.dll")]
    private static extern IntPtr GetStdHandle(int id);

    [DllImport("kernel32.dll")]
    private static extern uint GetFileType(IntPtr handle);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int MessageBox(IntPtr window, string message, string title, uint type);

    private static bool Redirected(int id)
    {
        uint type = GetFileType(GetStdHandle(id));
        return type == 1 || type == 3; // disk or pipe
    }

    // Framework ProcessStartInfo only accepts a single Windows command line.
    // Escape double quotes and the runs of backslashes immediately before them.
    private static void AppendArgument(StringBuilder line, string argument)
    {
        if (line.Length != 0) line.Append(' ');
        line.Append('"');
        int slashes = 0;
        foreach (char c in argument)
        {
            if (c == '\\') { ++slashes; continue; }
            line.Append('\\', c == '"' ? 2 * slashes + 1 : slashes);
            line.Append(c);
            slashes = 0;
        }
        line.Append('\\', 2 * slashes).Append('"');
    }

    private static async Task<string> ErrorTail(StreamReader reader)
    {
        var tail = new StringBuilder();
        var buffer = new char[2048];
        int count;
        while ((count = await reader.ReadAsync(buffer, 0, buffer.Length)) != 0)
        {
            tail.Append(buffer, 0, count);
            if (tail.Length > 4096) tail.Remove(0, tail.Length - 4096);
        }
        return tail.ToString().Trim();
    }

    public static int Main(string[] args)
    {
        // Preserve the caller's pipes before attempting to attach a console.
        bool cli = Redirected(-11) || Redirected(-12) || AttachConsole(uint.MaxValue);
        try
        {
            string dir = AppDomain.CurrentDomain.BaseDirectory;
            foreach (string name in new[] { "node.exe", "player.cjs", "ultra.node" })
                if (!File.Exists(Path.Combine(dir, name)))
                    throw new FileNotFoundException("Missing " + name + ". Extract the entire UltraWater folder.");

            var line = new StringBuilder();
            AppendArgument(line, Path.Combine(dir, "player.cjs"));
            foreach (string arg in args) AppendArgument(line, arg);

            var start = new ProcessStartInfo(Path.Combine(dir, "node.exe"), line.ToString()) {
                WorkingDirectory = Environment.CurrentDirectory,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardErrorEncoding = Encoding.UTF8
            };
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables.Remove("NODE_PATH");
            using (var child = Process.Start(start))
            {
                var output = child.StandardOutput.BaseStream.CopyToAsync(cli ? Console.OpenStandardOutput() : Stream.Null);
                Task<string> tail = cli ? null : ErrorTail(child.StandardError);
                Task error = cli ? child.StandardError.BaseStream.CopyToAsync(Console.OpenStandardError()) : tail;
                child.WaitForExit();
                Task.WaitAll(output, error);
                if (!cli && child.ExitCode != 0)
                    MessageBox(IntPtr.Zero, "Ultra Water exited with code " + child.ExitCode + ".\n\n" + tail.Result,
                               "Ultra Water", 0x10);
                return child.ExitCode;
            }
        }
        catch (Exception error)
        {
            if (cli) Console.Error.WriteLine("Ultra Water: " + error.Message);
            else MessageBox(IntPtr.Zero, error.Message, "Ultra Water", 0x10);
            return 1;
        }
    }
}
