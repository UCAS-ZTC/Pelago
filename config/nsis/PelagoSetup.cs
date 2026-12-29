// One-click Windows setup window. Compiled at package time with the Windows
// .NET Framework compiler. Only the NSIS process can advance the installation.
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: DefaultDllImportSearchPaths(DllImportSearchPath.System32)]

internal sealed class PelagoSetup : Form
{
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern int GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(int action, int param, out int enabled, int flags);
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindowAsync(IntPtr hwnd, int command);
    [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr hwnd, int colorKey, byte alpha, int flags);
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, int flags);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int processId);
    [DllImport("user32.dll")] static extern int GetWindowThreadProcessId(IntPtr hwnd, out int processId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool ShutdownBlockReasonCreate(IntPtr hwnd, string reason);
    delegate bool WindowVisitor(IntPtr hwnd, IntPtr state);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowVisitor visit, IntPtr state);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int key, ref int value, int size);

    static string Marker(string name) { return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "ui-" + name); }

    static bool IsOwnerExited(Process process)
    {
        try { return process.HasExited; }
        catch (Win32Exception) { return true; }
        catch (InvalidOperationException) { return true; }
    }

    [STAThread]
    static void Main(string[] args)
    {
        // owner process id, version, "update" or "install", NSIS language id, NSIS window handle
        if (args.Length != 5) return;
        IntPtr nsisWindow = IntPtr.Zero;
        bool replacesNsisWindow = false, finished = false;
        try
        {
            nsisWindow = new IntPtr(long.Parse(args[4], CultureInfo.InvariantCulture));
            bool dpiSet = false;
            try { dpiSet = SetProcessDpiAwarenessContext(new IntPtr(-4)); }
            catch (EntryPointNotFoundException) { }
            if (!dpiSet) SetProcessDPIAware();
            Application.EnableVisualStyles();
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
            using (var owner = Process.GetProcessById(int.Parse(args[0], CultureInfo.InvariantCulture)))
            using (var form = new PelagoSetup(owner, args[1], args[2] == "update", args[3], nsisWindow))
            {
                // Prepare the window before handing it off. On startup timeout
                // NSIS shows its default banner, so never show a second window.
                File.WriteAllText(Marker("ready"), "");
                for (int i = 0; i < 110 && !IsOwnerExited(owner); i++)
                {
                    if (File.Exists(Marker("show")))
                    {
                        replacesNsisWindow = true;
                        Application.Run(form);
                        finished = form.leaving;
                        break;
                    }
                    Thread.Sleep(20);
                }
            }
        }
        catch (Exception)
        {
            // The installer owns errors and retries. Do not present a CLR dialog.
        }
        finally
        {
            // This window failed while files are still being replaced: bring the NSIS window back,
            // so that the user never faces a running installation with nothing on screen.
            if (replacesNsisWindow && !finished)
            {
                SetLayeredWindowAttributes(nsisWindow, 0, 255, LWA_ALPHA);
                ShowWindowAsync(nsisWindow, SW_SHOW);
            }
            try { File.WriteAllText(Marker("closed"), ""); }
            catch (Exception) { }
        }
    }

    const int W = 600, H = 406;
    const int WM_DPICHANGED = 0x02E0, WM_NCLBUTTONDBLCLK = 0x00A3, HTCAPTION = 2;
    const int SW_HIDE = 0, SW_SHOW = 5, LWA_ALPHA = 2, ASFW_ANY = -1;
    const int SWP_KEEP_BOUNDS_ASYNC = 0x4013; // NOSIZE | NOMOVE | NOACTIVATE | ASYNCWINDOWPOS
    static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
    readonly Process installer;
    readonly int installerId;
    readonly IntPtr nsisWindow;
    IntPtr raisedDialog;
    readonly string version;
    readonly bool update, chinese, traditional, motion, highContrast;
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    readonly Button minimize = new Button();
    readonly Image logo;
    readonly Font wordmark, headline, body, small;
    Font minimizeFont;
    readonly Color bg, ink, muted, accent, track, headerBg, headerInk, headerMuted, border;
    float scale;
    int stage = -1;
    long lastCheck = -200, finishTime, stageTime, lastPaintedSecond = -1;
    int lastPaintedStage = -1;
    bool leaving, lastPaintedSlowHint;

    string T(string cn, string tw, string en) { return traditional ? tw : chinese ? cn : en; }

    PelagoSetup(Process owner, string release, bool upgrade, string language, IntPtr standardWindow)
    {
        installer = owner;
        installerId = owner.Id;
        nsisWindow = standardWindow;
        version = "v" + release;
        update = upgrade;
        // PELAGO_CHOOSE_LANGUAGE in pelago-progress.nsh decides, so every installer window agrees.
        traditional = language == "1028";
        chinese = traditional || language == "2052";
        highContrast = SystemInformation.HighContrast;
        int animate;
        motion = !highContrast && SystemParametersInfo(0x1042, 0, out animate, 0) && animate != 0;
        bg = highContrast ? SystemColors.Window : Color.White;
        ink = highContrast ? SystemColors.WindowText : Color.FromArgb(15, 35, 52);
        muted = highContrast ? SystemColors.GrayText : Color.FromArgb(78, 97, 111);
        accent = highContrast ? SystemColors.Highlight : Color.FromArgb(0, 119, 114);
        track = highContrast ? SystemColors.GrayText : Color.FromArgb(222, 231, 234);
        headerBg = highContrast ? SystemColors.Highlight : Color.FromArgb(24, 53, 77);
        headerInk = highContrast ? SystemColors.HighlightText : Color.White;
        headerMuted = highContrast ? SystemColors.HighlightText : Color.FromArgb(188, 218, 229);
        border = highContrast ? SystemColors.WindowText : Color.FromArgb(44, 30, 61, 80);
        var font = T("Microsoft YaHei UI", "Microsoft JhengHei UI", "Segoe UI");
        wordmark = new Font("Segoe UI", 20, FontStyle.Bold, GraphicsUnit.Pixel);
        headline = new Font(font, 24, FontStyle.Bold, GraphicsUnit.Pixel);
        body = new Font(font, 14, FontStyle.Regular, GraphicsUnit.Pixel);
        small = new Font(font, 13, FontStyle.Regular, GraphicsUnit.Pixel);
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("logo"))
        using (var source = Image.FromStream(stream)) logo = new Bitmap(source);
        using (var bitmap = new Bitmap(logo, 32, 32))
        {
            var handle = bitmap.GetHicon();
            try
            {
                using (var icon = Icon.FromHandle(handle)) Icon = (Icon)icon.Clone();
            }
            finally
            {
                DestroyIcon(handle);
            }
        }

        FormBorderStyle = FormBorderStyle.None;
        MaximizeBox = false;
        AutoScaleMode = AutoScaleMode.None;
        StartPosition = FormStartPosition.CenterScreen;
        DoubleBuffered = true;
        BackColor = bg;
        KeyPreview = true;
        minimize.AccessibleName = T("最小化", "最小化", "Minimize");
        minimize.FlatStyle = FlatStyle.Flat;
        minimize.FlatAppearance.BorderSize = highContrast ? 1 : 0;
        minimize.FlatAppearance.BorderColor = headerInk;
        minimize.FlatAppearance.MouseOverBackColor = highContrast ? SystemColors.Window : Color.FromArgb(47, 80, 103);
        minimize.BackColor = headerBg;
        minimize.ForeColor = headerInk;
        minimize.Text = "−";
        minimize.Cursor = Cursors.Hand;
        minimize.Click += delegate { WindowState = FormWindowState.Minimized; };
        Controls.Add(minimize);
        int dpi = 96;
        try { dpi = GetDpiForWindow(Handle); } catch (EntryPointNotFoundException) { }
        ApplyDpi(dpi, null);
        int corner = 2;
        try { DwmSetWindowAttribute(Handle, 33, ref corner, 4); }
        catch (DllNotFoundException) { }
        catch (EntryPointNotFoundException) { }
        timer.Interval = motion ? 33 : 200;
        timer.Tick += delegate { RefreshStatus(); };
        Shown += delegate
        {
            ShutdownBlockReasonCreate(Handle, TitleText());
            RefreshStatus();
            timer.Start();
        };
    }

    // The NSIS window has no purpose while this one is on screen, and it can appear late.
    void HideNsisWindow()
    {
        if (IsWindowVisible(nsisWindow)) ShowWindowAsync(nsisWindow, SW_HIDE);
    }

    // A question or error of the installer belongs to the hidden NSIS window, so it has no taskbar
    // button. Keep it above every other window, or the user could wait for it without seeing it.
    void RaiseInstallerDialog()
    {
        if (raisedDialog != IntPtr.Zero && IsWindowVisible(raisedDialog)) return;
        raisedDialog = IntPtr.Zero;
        EnumWindows(delegate(IntPtr hwnd, IntPtr state)
        {
            int processId;
            GetWindowThreadProcessId(hwnd, out processId);
            if (processId != installerId || hwnd == nsisWindow || !IsWindowVisible(hwnd)) return true;
            var name = new StringBuilder(16);
            GetClassName(hwnd, name, name.Capacity);
            if (name.ToString() != "#32770") return true;
            raisedDialog = hwnd;
            SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_KEEP_BOUNDS_ASYNC);
            SetForegroundWindow(hwnd);
            return false;
        }, IntPtr.Zero);
    }

    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr icon);

    void ApplyDpi(int dpi, Point? suggestedLocation)
    {
        float nextScale = dpi > 0 ? Math.Max(1, dpi / 96f) : 1f;
        bool scaleChanged = minimizeFont == null || Math.Abs(nextScale - scale) > 0.001f;
        scale = nextScale;
        Size targetSize = new Size((int)(W * scale), (int)(H * scale));
        if (suggestedLocation.HasValue) Bounds = new Rectangle(suggestedLocation.Value, targetSize);
        else ClientSize = targetSize;
        minimize.Bounds = new Rectangle((int)(546 * scale), (int)(16 * scale), (int)(36 * scale), (int)(32 * scale));
        if (scaleChanged)
        {
            var nextFont = new Font("Segoe UI", 20 * scale, FontStyle.Bold, GraphicsUnit.Pixel);
            var previous = minimizeFont;
            minimizeFont = nextFont;
            minimize.Font = nextFont;
            if (previous != null) previous.Dispose();
        }
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == WM_NCLBUTTONDBLCLK && m.WParam.ToInt64() == HTCAPTION) return;
        base.WndProc(ref m);
        if (m.Msg == WM_DPICHANGED && minimize != null)
        {
            int dpi = (int)(m.WParam.ToInt64() & 0xFFFF);
            Point? suggested = null;
            if (m.LParam != IntPtr.Zero)
            {
                suggested = new Point(Marshal.ReadInt32(m.LParam, 0), Marshal.ReadInt32(m.LParam, 4));
            }
            ApplyDpi(dpi, suggested);
        }
    }

    protected override void OnMouseDown(MouseEventArgs e)
    {
        if (e.Button == MouseButtons.Left && e.Y < 220 * scale)
        {
            ReleaseCapture();
            SendMessage(Handle, 0xA1, new IntPtr(2), IntPtr.Zero);
        }
        base.OnMouseDown(e);
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (!leaving && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            WindowState = FormWindowState.Minimized;
        }
        // Windows lets a program without a visible window be ended at shutdown, and the installer
        // has none now. Hold the shutdown here until the files are in place.
        if (!leaving && e.CloseReason == CloseReason.WindowsShutDown) e.Cancel = true;
        base.OnFormClosing(e);
    }

    void RefreshStatus()
    {
        long ms = clock.ElapsedMilliseconds;
        if (ms - lastCheck >= 90)
        {
            lastCheck = ms;
            if (IsOwnerExited(installer) || File.Exists(Marker("abort")) || (stage == 3 && ms - finishTime > 480))
            {
                leaving = true;
                // Hand the foreground to the error message or to Pelago itself.
                AllowSetForegroundWindow(ASFW_ANY);
                Close();
                return;
            }
            HideNsisWindow();
            RaiseInstallerDialog();
            int next = File.Exists(Marker("complete")) ? 3 : File.Exists(Marker("register")) ? 2 :
                File.Exists(Marker("unpack")) ? 1 : 0;
            if (next > stage)
            {
                stage = next;
                stageTime = ms;
                if (stage == 3) finishTime = ms;
                Text = AccessibleName = TitleText();
                AccessibilityNotifyClients(AccessibleEvents.NameChange, -1);
            }
        }
        if (WindowState != FormWindowState.Minimized)
        {
            long elapsedSecond = ms / 1000;
            bool slowHint = ms - stageTime > 45000;
            if (motion || elapsedSecond != lastPaintedSecond || stage != lastPaintedStage || slowHint != lastPaintedSlowHint)
            {
                lastPaintedSecond = elapsedSecond;
                lastPaintedStage = stage;
                lastPaintedSlowHint = slowHint;
                Invalidate();
            }
        }
    }

    string TitleText()
    {
        if (stage == 3) return update ? T("Pelago 已更新", "Pelago 已更新", "Pelago is up to date") :
            T("Pelago 安装完成", "Pelago 安裝完成", "Pelago is installed");
        if (stage == 2) return T("正在完成设置", "正在完成設定", "Finishing setup");
        if (stage == 1) return update ? T("正在更新 Pelago", "正在更新 Pelago", "Updating Pelago") :
            T("正在安装 Pelago", "正在安裝 Pelago", "Installing Pelago");
        return update ? T("正在准备更新", "正在準備更新", "Preparing your update") :
            T("正在准备安装", "正在準備安裝", "Preparing setup");
    }

    string Hint(long ms)
    {
        if (stage == 3) return T("一切就绪。", "一切就緒。", "Everything is ready.");
        if (ms - stageTime > 45000) return T("仍在处理中，请留意系统提示，暂时不要关机。", "仍在處理中，請留意系統提示，暫時不要關機。", "Still working. Check for prompts and keep your PC on.");
        if (stage == 2) return T("正在保存安装信息，即将完成。", "正在儲存安裝資訊，即將完成。", "Saving installation details. Almost there.");
        if (stage != 1) return T("正在检查当前版本和运行中的程序。", "正在檢查目前版本和執行中的程式。", "Checking for an existing installation and running apps.");
        return T("正在解压并写入应用文件。你可以最小化窗口，继续手头的工作。", "正在解壓縮並寫入應用程式。你可以最小化視窗，繼續手邊的工作。", "Unpacking files. You can minimize this window and keep working.");
    }

    static void Label(Graphics g, string text, Font font, Color color, float x, float y, float width, float height = 36f)
    {
        using (var brush = new SolidBrush(color))
        using (var format = new StringFormat { FormatFlags = StringFormatFlags.NoWrap, Trimming = StringTrimming.EllipsisCharacter })
            g.DrawString(text, font, brush, new RectangleF(x, y, width, height), format);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.ScaleTransform(scale, scale);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
        var ms = clock.ElapsedMilliseconds;
        double t = motion ? ms / 1000.0 : 0;
        if (highContrast)
        {
            using (var headerBrush = new SolidBrush(headerBg)) g.FillRectangle(headerBrush, 0, 0, W, 213);
        }
        else
        {
            Seascape.Draw(g, t);
        }
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.DrawImage(logo, 21, 12, 40, 40);
        Label(g, "Pelago", wordmark, headerInk, 65, 17, 160, 30);
        float wordmarkWidth = g.MeasureString("Pelago", wordmark, PointF.Empty, StringFormat.GenericTypographic).Width;
        float versionX = 65 + wordmarkWidth + 10;
        Label(g, version, small, headerMuted, versionX, 24, Math.Max(40, 536 - versionX), 24);
        Label(g, TitleText(), headline, ink, 31, 233, 480, 34);
        Label(g, Hint(ms), body, muted, 33, 276, 534, 28);
        var elapsed = TimeSpan.FromMilliseconds(ms);
        Label(g, ((int)elapsed.TotalMinutes).ToString("00") + ":" + elapsed.Seconds.ToString("00"), body, muted, 522, 244, 54, 24);
        var titles = new[] { T("准备", "準備", "Prepare"), T("安装文件", "安裝檔案", "Install files"), T("完成设置", "完成設定", "Finish setup") };
        for (int i = 0; i < 3; ++i)
        {
            int x = 36 + 180 * i;
            bool active = stage == i, done = stage > i;
            var color = active || done ? accent : muted;
            using (var pen = new Pen(done ? accent : track, 5))
            {
                pen.StartCap = pen.EndCap = LineCap.Round;
                g.DrawLine(pen, x, 325, x + 166, 325);
                if (active)
                {
                    pen.Color = accent;
                    float sweep = (float)(0.5 - 0.5 * Math.Cos(t * 3.0));
                    float offset = motion ? 100 * sweep : 0;
                    g.DrawLine(pen, x + offset, 325, x + offset + (motion ? 66 : 166), 325);
                }
            }
            using (var pen = new Pen(color, 1.6f))
            {
                if (done) g.DrawLines(pen, new[] { new Point(x, 359), new Point(x + 4, 363), new Point(x + 12, 354) });
                else if (active) using (var dot = new SolidBrush(color)) g.FillEllipse(dot, x + 1, 354, 10, 10);
                else g.DrawEllipse(pen, x + 1, 354, 10, 10);
            }
            Label(g, titles[i], body, color, x + 19, 348, 152, 24);
        }
        using (var edge = new Pen(border)) g.DrawRectangle(edge, 0, 0, W - 1, H - 1);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            timer.Dispose();
            logo.Dispose();
            if (minimizeFont != null) minimizeFont.Dispose();
            wordmark.Dispose(); body.Dispose(); headline.Dispose(); small.Dispose();
        }
        base.Dispose(disposing);
    }
}
