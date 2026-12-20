// One-click Windows setup window. Compiled at package time with the Windows
// .NET Framework compiler. Only the NSIS process can advance the installation.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

internal sealed class PelagoSetup : Form
{
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern int GetDpiForWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool SystemParametersInfo(int action, int param, out int enabled, int flags);
    [DllImport("user32.dll")] static extern bool ReleaseCapture();
    [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr hwnd, int msg, IntPtr w, IntPtr l);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr hwnd, int key, ref int value, int size);

    static string Marker(string name) { return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "ui-" + name); }

    [STAThread]
    static void Main(string[] args)
    {
        if (args.Length != 3) return;
        try
        {
            try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
            catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
            Application.EnableVisualStyles();
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
            using (var owner = Process.GetProcessById(int.Parse(args[0], CultureInfo.InvariantCulture)))
            using (var form = new PelagoSetup(owner, args[1], args[2] == "update"))
            {
                // Prepare the window before handing it off. On startup timeout
                // NSIS keeps its default banner, so never show a second window.
                File.WriteAllText(Marker("ready"), "");
                for (int i = 0; i < 110 && !owner.HasExited; i++)
                {
                    if (File.Exists(Marker("show")))
                    {
                        Application.Run(form);
                        break;
                    }
                    Thread.Sleep(20);
                }
            }
            File.WriteAllText(Marker("closed"), "");
        }
        catch (Exception)
        {
            // The installer owns errors and retries. Do not present a CLR dialog.
        }
    }

    const int W = 600, H = 406;
    readonly Process installer;
    readonly string version;
    readonly bool update, chinese, traditional, motion;
    readonly Stopwatch clock = Stopwatch.StartNew();
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    readonly Button minimize = new Button();
    readonly Image logo;
    readonly Font wordmark, headline, body, small;
    readonly Color ink = Color.FromArgb(15, 35, 52), muted = Color.FromArgb(78, 97, 111);
    readonly Color accent = Color.FromArgb(0, 119, 114);
    float scale;
    int stage = -1;
    long lastCheck = -200, finishTime, stageTime;
    bool leaving;

    string T(string cn, string tw, string en) { return traditional ? tw : chinese ? cn : en; }

    PelagoSetup(Process owner, string release, bool upgrade)
    {
        installer = owner;
        version = "v" + release;
        update = upgrade;
        var culture = CultureInfo.CurrentUICulture;
        chinese = culture.TwoLetterISOLanguageName == "zh";
        traditional = chinese && (culture.Name == "zh-TW" || culture.Name == "zh-HK" || culture.Name == "zh-MO" || culture.Name.Contains("Hant"));
        int animate;
        motion = !SystemInformation.HighContrast && SystemParametersInfo(0x1042, 0, out animate, 0) && animate != 0;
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
            using (var icon = Icon.FromHandle(handle)) Icon = (Icon)icon.Clone();
            DestroyIcon(handle);
        }

        FormBorderStyle = FormBorderStyle.None;
        AutoScaleMode = AutoScaleMode.None;
        StartPosition = FormStartPosition.CenterScreen;
        DoubleBuffered = true;
        BackColor = Color.White;
        KeyPreview = true;
        minimize.AccessibleName = T("最小化", "最小化", "Minimize");
        minimize.FlatStyle = FlatStyle.Flat;
        minimize.FlatAppearance.BorderSize = 0;
        minimize.FlatAppearance.MouseOverBackColor = Color.FromArgb(47, 80, 103);
        minimize.BackColor = Color.FromArgb(24, 53, 77);
        minimize.ForeColor = Color.White;
        minimize.Font = wordmark;
        minimize.Text = "−";
        minimize.Cursor = Cursors.Hand;
        minimize.Click += delegate { WindowState = FormWindowState.Minimized; };
        Controls.Add(minimize);
        int dpi = 96;
        try { dpi = GetDpiForWindow(Handle); } catch (EntryPointNotFoundException) { }
        ResizeForDpi(dpi);
        int corner = 2;
        DwmSetWindowAttribute(Handle, 33, ref corner, 4);
        timer.Interval = motion ? 33 : 125;
        timer.Tick += delegate { RefreshStatus(); };
        Shown += delegate { RefreshStatus(); timer.Start(); };
    }

    [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr icon);

    void ResizeForDpi(int dpi)
    {
        scale = Math.Max(1, dpi / 96f);
        ClientSize = new Size((int)(W * scale), (int)(H * scale));
        minimize.Bounds = new Rectangle((int)(546 * scale), (int)(16 * scale), (int)(36 * scale), (int)(32 * scale));
    }

    protected override void WndProc(ref Message m)
    {
        base.WndProc(ref m);
        if (m.Msg == 0x02e0 && minimize != null) ResizeForDpi(m.WParam.ToInt32() & 65535);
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
        base.OnFormClosing(e);
    }

    void RefreshStatus()
    {
        long ms = clock.ElapsedMilliseconds;
        if (ms - lastCheck >= 90)
        {
            lastCheck = ms;
            if (installer.HasExited || (stage == 3 && ms - finishTime > 480))
            {
                leaving = true;
                Close();
                return;
            }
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
        if (WindowState != FormWindowState.Minimized) Invalidate();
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

    static void Label(Graphics g, string text, Font font, Color color, float x, float y)
    {
        using (var brush = new SolidBrush(color)) g.DrawString(text, font, brush, x, y);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.ScaleTransform(scale, scale);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
        var ms = clock.ElapsedMilliseconds;
        double t = motion ? ms / 1000.0 : 0;
        Seascape.Draw(g, t);
        g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        g.DrawImage(logo, 21, 12, 40, 40);
        Label(g, "Pelago", wordmark, Color.White, 65, 17);
        Label(g, version, small, Color.FromArgb(188, 218, 229), 146, 24);
        Label(g, TitleText(), headline, ink, 31, 233);
        Label(g, Hint(ms), body, muted, 33, 276);
        var elapsed = TimeSpan.FromMilliseconds(ms);
        Label(g, ((int)elapsed.TotalMinutes).ToString("00") + ":" + elapsed.Seconds.ToString("00"), body, muted, 522, 244);
        var titles = new[] { T("准备", "準備", "Prepare"), T("安装文件", "安裝檔案", "Install files"), T("完成设置", "完成設定", "Finish setup") };
        for (int i = 0; i < 3; ++i)
        {
            int x = 36 + 180 * i;
            bool active = stage == i, done = stage > i;
            var color = active || done ? accent : muted;
            using (var pen = new Pen(done ? accent : Color.FromArgb(222, 231, 234), 5))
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
            Label(g, titles[i], body, color, x + 19, 348);
        }
        using (var edge = new Pen(Color.FromArgb(44, 30, 61, 80))) g.DrawRectangle(edge, 0, 0, W - 1, H - 1);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            timer.Dispose();
            logo.Dispose();
            wordmark.Dispose(); body.Dispose(); headline.Dispose(); small.Dispose();
        }
        base.Dispose(disposing);
    }
}
