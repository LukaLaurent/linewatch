param([string]$Url, [string]$Data, [string]$Lib, [string]$Icon, [string]$Theme = 'system')
$ErrorActionPreference = 'Stop'

$key = [BitConverter]::ToString([Security.Cryptography.SHA1]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($Data.ToLowerInvariant()))).Replace('-', '').Substring(0, 16)
$eventName = 'Local\Linewatch.Window.' + $key
New-Item -ItemType Directory -Force -Path $Data | Out-Null
$urlFile = Join-Path $Data 'url.txt'
[IO.File]::WriteAllText($urlFile, $Url)
$existing = $null
if ([Threading.EventWaitHandle]::TryOpenExisting($eventName, [ref]$existing)) { [void]$existing.Set(); exit 0 }
$created = $false
$signal = New-Object Threading.EventWaitHandle($false, [Threading.EventResetMode]::AutoReset, $eventName, [ref]$created)
if (-not $created) { [void]$signal.Set(); exit 0 }

$arch = switch ($env:PROCESSOR_ARCHITECTURE) { 'ARM64' { 'arm64' } 'x86' { 'x86' } default { 'x64' } }
$core = Join-Path $Lib 'Microsoft.Web.WebView2.Core.dll'
$wf = Join-Path $Lib 'Microsoft.Web.WebView2.WinForms.dll'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[void][Reflection.Assembly]::UnsafeLoadFrom($core)
[void][Reflection.Assembly]::UnsafeLoadFrom($wf)

$src = @'
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

public class LwWindow : Form
{
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
    [DllImport("user32.dll")] static extern int GetSystemMetricsForDpi(int i, uint dpi);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int s);
    [DllImport("shell32.dll")] static extern int SetCurrentProcessExplicitAppUserModelID([MarshalAs(UnmanagedType.LPWStr)] string id);

    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [StructLayout(LayoutKind.Sequential)] struct NCCALC { public RECT r0, r1, r2; public IntPtr pos; }

    WebView2 web;
    string urlFile, boundsFile, dataDir, current;
    EventWaitHandle signal;
    bool dark, wasMax;
    Rectangle normal;

    public static void Prepare()
    {
        try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch { }
        try { SetCurrentProcessExplicitAppUserModelID("NovaFox.Linewatch"); } catch { }
        Application.EnableVisualStyles();
    }

    public LwWindow(string url, string data, string loader, string icon, bool isDark, EventWaitHandle sig)
    {
        current = url;
        dataDir = data;
        urlFile = Path.Combine(data, "url.txt");
        boundsFile = Path.Combine(data, "bounds.txt");
        signal = sig;
        dark = isDark;
        Text = "Linewatch";
        if (File.Exists(icon)) Icon = new Icon(icon);
        BackColor = dark ? Color.FromArgb(0x16, 0x19, 0x1D) : Color.FromArgb(0xF5, 0xF3, 0xEF);
        StartPosition = FormStartPosition.Manual;
        PlaceWindow();
        CoreWebView2Environment.SetLoaderDllFolderPath(loader);
        web = new WebView2();
        web.Dock = DockStyle.Fill;
        web.DefaultBackgroundColor = BackColor;
        web.CreationProperties = new CoreWebView2CreationProperties();
        web.CreationProperties.UserDataFolder = Path.Combine(data, "profile");
        web.CoreWebView2InitializationCompleted += OnReady;
        Controls.Add(web);
        Thread t = new Thread(WaitSignal);
        t.IsBackground = true;
        t.Start();
    }

    double Scale()
    {
        using (Graphics g = CreateGraphics()) return g.DpiX / 96.0;
    }

    void PlaceWindow()
    {
        double s = Scale();
        MinimumSize = new Size((int)(720 * s), (int)(520 * s));
        Rectangle area = Screen.PrimaryScreen.WorkingArea;
        int w = Math.Min((int)(1360 * s), area.Width - 40), h = Math.Min((int)(900 * s), area.Height - 40);
        Bounds = new Rectangle(area.X + (area.Width - w) / 2, area.Y + (area.Height - h) / 2, w, h);
        normal = Bounds;
        try
        {
            string[] p = File.ReadAllText(boundsFile).Split(',');
            Rectangle r = new Rectangle(int.Parse(p[0]), int.Parse(p[1]), int.Parse(p[2]), int.Parse(p[3]));
            foreach (Screen sc in Screen.AllScreens)
            {
                if (sc.WorkingArea.IntersectsWith(new Rectangle(r.X + 40, r.Y + 10, Math.Max(1, r.Width - 80), 30))) { Bounds = r; break; }
            }
            normal = Bounds;
            if (p.Length > 4 && p[4] == "1") WindowState = FormWindowState.Maximized;
        }
        catch { }
    }

    void SaveBounds()
    {
        try
        {
            Rectangle r = WindowState == FormWindowState.Normal ? Bounds : normal;
            File.WriteAllText(boundsFile, r.X + "," + r.Y + "," + r.Width + "," + r.Height + "," + (WindowState == FormWindowState.Maximized ? "1" : "0"));
        }
        catch { }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        SetDark(dark);
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        ShowWindow(Handle, WindowState == FormWindowState.Maximized ? 3 : 1);
        Activate();
        web.EnsureCoreWebView2Async(null);
    }

    void SetDark(bool d)
    {
        dark = d;
        int v = d ? 1 : 0;
        try { DwmSetWindowAttribute(Handle, 20, ref v, 4); } catch { }
        BackColor = d ? Color.FromArgb(0x16, 0x19, 0x1D) : Color.FromArgb(0xF5, 0xF3, 0xEF);
        if (web != null) web.DefaultBackgroundColor = BackColor;
    }

    void OnReady(object sender, CoreWebView2InitializationCompletedEventArgs e)
    {
        if (!e.IsSuccess) { Environment.ExitCode = 3; Close(); return; }
        CoreWebView2Settings st = web.CoreWebView2.Settings;
        st.AreDefaultContextMenusEnabled = false;
        st.AreDevToolsEnabled = false;
        st.IsStatusBarEnabled = false;
        st.IsZoomControlEnabled = false;
        st.IsPinchZoomEnabled = false;
        st.IsSwipeNavigationEnabled = false;
        st.IsGeneralAutofillEnabled = false;
        st.IsPasswordAutosaveEnabled = false;
        try { st.IsNonClientRegionSupportEnabled = true; } catch { }
        web.CoreWebView2.NewWindowRequested += delegate (object s, CoreWebView2NewWindowRequestedEventArgs a)
        {
            a.Handled = true;
            OpenOutside(a.Uri);
        };
        web.CoreWebView2.NavigationStarting += delegate (object s, CoreWebView2NavigationStartingEventArgs a)
        {
            if (!a.Uri.StartsWith("http://127.0.0.1:")) { a.Cancel = true; OpenOutside(a.Uri); }
        };
        web.CoreWebView2.DocumentTitleChanged += delegate { Text = web.CoreWebView2.DocumentTitle; };
        web.CoreWebView2.WebMessageReceived += OnMessage;
        web.CoreWebView2.Navigate(current);
    }

    void OpenOutside(string uri)
    {
        if (uri != null && (uri.StartsWith("https://") || uri.StartsWith("http://")))
        {
            try { Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true }); } catch { }
        }
    }

    void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        string m;
        try { m = e.TryGetWebMessageAsString(); } catch { return; }
        if (m == "min") WindowState = FormWindowState.Minimized;
        else if (m == "max") WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
        else if (m == "close") Close();
        else if (m == "dark") SetDark(true);
        else if (m == "light") SetDark(false);
        else if (m == "state") SendState();
    }

    void SendState()
    {
        if (web == null || web.CoreWebView2 == null) return;
        try { web.CoreWebView2.PostWebMessageAsString(WindowState == FormWindowState.Maximized ? "max" : "normal"); } catch { }
    }

    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if (WindowState == FormWindowState.Normal)
        {
            if (wasMax && !normal.IsEmpty) { wasMax = false; Rectangle n = normal; BeginInvoke(new Action(delegate { if (WindowState == FormWindowState.Normal) Bounds = n; })); }
        }
        else if (WindowState == FormWindowState.Maximized) wasMax = true;
        SendState();
    }

    protected override void OnResizeEnd(EventArgs e)
    {
        base.OnResizeEnd(e);
        if (WindowState == FormWindowState.Normal) normal = Bounds;
    }

    protected override void OnMove(EventArgs e)
    {
        base.OnMove(e);
        if (WindowState == FormWindowState.Normal && !wasMax && IsHandleCreated && Visible) normal = Bounds;
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        SaveBounds();
        base.OnFormClosing(e);
    }

    void WaitSignal()
    {
        while (true)
        {
            signal.WaitOne();
            try { BeginInvoke(new Action(Reveal)); } catch { return; }
        }
    }

    void Reveal()
    {
        try
        {
            string u = File.ReadAllText(urlFile).Trim();
            if (u.Length > 0 && u != current && web.CoreWebView2 != null) { current = u; web.CoreWebView2.Navigate(u); }
        }
        catch { }
        if (WindowState == FormWindowState.Minimized) ShowWindow(Handle, 9);
        Activate();
        SetForegroundWindow(Handle);
    }

    int Frame()
    {
        uint dpi = GetDpiForWindow(Handle);
        return GetSystemMetricsForDpi(33, dpi) + GetSystemMetricsForDpi(92, dpi);
    }

    [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x83 && m.WParam != IntPtr.Zero)
        {
            NCCALC p = (NCCALC)Marshal.PtrToStructure(m.LParam, typeof(NCCALC));
            int top = p.r0.T;
            base.WndProc(ref m);
            p = (NCCALC)Marshal.PtrToStructure(m.LParam, typeof(NCCALC));
            p.r0.T = top + (IsZoomed(Handle) ? Frame() : 0);
            Marshal.StructureToPtr(p, m.LParam, false);
            m.Result = IntPtr.Zero;
            return;
        }
        base.WndProc(ref m);
    }
}
'@

Add-Type -TypeDefinition $src -ReferencedAssemblies System.Windows.Forms, System.Drawing, $core, $wf
$dark = $Theme -eq 'dark'
if ($Theme -eq 'system') {
  try { $dark = (Get-ItemPropertyValue 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize' 'AppsUseLightTheme') -eq 0 } catch {}
}
[LwWindow]::Prepare()
$form = New-Object LwWindow($Url, $Data, (Join-Path $Lib $arch), $Icon, $dark, $signal)
[Windows.Forms.Application]::Run($form)
exit [Environment]::ExitCode
