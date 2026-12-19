using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Windows.ApplicationModel;
using Windows.ApplicationModel.Activation;
using Windows.Foundation;

namespace Linewatch
{
    internal static class Launcher
    {
        private const string TaskId = "LinewatchStartup";

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetCurrentPackageFamilyName(ref uint length, StringBuilder name);

        [STAThread]
        private static int Main(string[] args)
        {
            if (args.Length >= 2 && args[0] == "--startup") return Startup(args[1]);
            if (args.Length >= 6 && args[0] == "--window") return Window(args);
            string pfn = Family();
            string root = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
            string home = pfn != null
                ? Path.Combine(Path.Combine(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Packages"), pfn), "LocalState")
                : Path.Combine(root, "home");
            Directory.CreateDirectory(home);
            StringBuilder line = new StringBuilder();
            line.Append(Quote(Path.Combine(root, "app\\server\\main.js"))).Append(" --home ").Append(Quote(home));
            if (FromStartup()) line.Append(" --background");
            ProcessStartInfo si = new ProcessStartInfo(Path.Combine(root, "app\\node\\node.exe"), line.ToString());
            si.UseShellExecute = false;
            si.CreateNoWindow = true;
            si.WorkingDirectory = root;
            if (pfn != null) si.EnvironmentVariables["LINEWATCH_PFN"] = pfn;
            si.EnvironmentVariables["LINEWATCH_HOST"] = Path.Combine(root, "Linewatch.exe");
            try
            {
                using (Process p = Process.Start(si))
                {
                    p.WaitForExit();
                    return p.ExitCode;
                }
            }
            catch (Exception e)
            {
                try { File.AppendAllText(Path.Combine(home, "launcher.log"), DateTime.Now.ToString("s") + " " + e.Message + Environment.NewLine); } catch { }
                return 1;
            }
        }

        private static int Window(string[] a)
        {
            string url = a[1], data = a[2], lib = a[3], icon = a[4], theme = a[5];
            AppDomain.CurrentDomain.AssemblyResolve += delegate (object s, ResolveEventArgs e)
            {
                string f = Path.Combine(lib, new System.Reflection.AssemblyName(e.Name).Name + ".dll");
                return File.Exists(f) ? System.Reflection.Assembly.LoadFrom(f) : null;
            };
            Directory.CreateDirectory(data);
            File.WriteAllText(Path.Combine(data, "url.txt"), url);
            string key;
            using (System.Security.Cryptography.SHA1 sha = System.Security.Cryptography.SHA1.Create())
                key = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(data.ToLowerInvariant()))).Replace("-", "").Substring(0, 16);
            string name = "Local\\Linewatch.Window." + key;
            EventWaitHandle existing;
            if (EventWaitHandle.TryOpenExisting(name, out existing)) { existing.Set(); return 0; }
            bool created;
            EventWaitHandle signal = new EventWaitHandle(false, EventResetMode.AutoReset, name, out created);
            if (!created) { signal.Set(); return 0; }
            bool dark = theme == "dark";
            if (theme == "system")
            {
                try
                {
                    object v = Microsoft.Win32.Registry.GetValue("HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", "AppsUseLightTheme", 1);
                    dark = v is int && (int)v == 0;
                }
                catch { }
            }
            string arch = Environment.GetEnvironmentVariable("PROCESSOR_ARCHITECTURE");
            arch = arch == "ARM64" ? "arm64" : arch == "x86" ? "x86" : "x64";
            return RunWindow(url, data, Path.Combine(lib, arch), icon, dark, signal);
        }

        [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
        private static int RunWindow(string url, string data, string loader, string icon, bool dark, EventWaitHandle signal)
        {
            LwWindow.Prepare();
            System.Windows.Forms.Application.Run(new LwWindow(url, data, loader, icon, dark, signal));
            return Environment.ExitCode;
        }

        private static string Quote(string s)
        {
            return "\"" + s + "\"";
        }

        private static string Family()
        {
            try
            {
                uint len = 256;
                StringBuilder sb = new StringBuilder((int)len);
                return GetCurrentPackageFamilyName(ref len, sb) == 0 && sb.Length > 0 ? sb.ToString() : null;
            }
            catch { return null; }
        }

        private static T Wait<T>(IAsyncOperation<T> op)
        {
            while (op.Status == AsyncStatus.Started) Thread.Sleep(10);
            if (op.Status != AsyncStatus.Completed) throw op.ErrorCode ?? new InvalidOperationException(op.Status.ToString());
            return op.GetResults();
        }

        private static bool FromStartup()
        {
            try
            {
                IActivatedEventArgs a = AppInstance.GetActivatedEventArgs();
                return a != null && a.Kind == ActivationKind.StartupTask;
            }
            catch { return false; }
        }

        private static int Startup(string what)
        {
            try
            {
                StartupTask task = Wait(StartupTask.GetAsync(TaskId));
                StartupTaskState s = task.State;
                if (what == "on" && s != StartupTaskState.Enabled && s != StartupTaskState.EnabledByPolicy) s = Wait(task.RequestEnableAsync());
                else if (what == "off") { task.Disable(); s = task.State; }
                bool on = s == StartupTaskState.Enabled || s == StartupTaskState.EnabledByPolicy;
                Console.Out.Write(on ? "on" : "off");
                if (what == "on" && !on) return 2;
                if (what == "off" && on) return 2;
                return 0;
            }
            catch (Exception e)
            {
                Console.Out.Write("error " + e.Message);
                return 1;
            }
        }
    }
}
