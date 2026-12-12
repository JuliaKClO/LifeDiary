using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace LifeDiary
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            bool smoke = args.Length == 1 && args[0] == "--smoke-test";
            if (args.Length != 0 && !smoke)
                return 2;
            string profile = smoke
                ? Path.Combine(Path.GetTempPath(), "LifeDiary-smoke-" + Guid.NewGuid().ToString("N"))
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LifeDiary");
            try
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Directory.CreateDirectory(profile);
                using (var profileLock = new FileStream(Path.Combine(profile, "instance.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
                using (var window = new ShellWindow(profile, smoke))
                {
                    Application.Run(window);
                    return window.ExitCode;
                }
            }
            catch (Exception exception)
            {
                if (smoke)
                    Console.Error.WriteLine(exception.GetType().Name + " " + exception.HResult.ToString("X8"));
                else
                    MessageBox.Show("Не удалось открыть дневник. Если он уже запущен, открой его через значок в области уведомлений.",
                        ShellWindow.AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 3;
            }
            finally
            {
                if (smoke)
                    RemoveSmokeProfile(profile);
            }
        }

        private static void RemoveSmokeProfile(string profile)
        {
            for (int attempt = 0; attempt < 20; attempt++)
            {
                try
                {
                    if (Directory.Exists(profile))
                        Directory.Delete(profile, true);
                    return;
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
                Thread.Sleep(150);
            }
            Console.Error.WriteLine("Could not remove temporary smoke profile.");
        }
    }

    internal sealed class ShellWindow : Form
    {
        internal const string AppName = "Дневник жизни";
        private const string Origin = "https://diary.local/";
        private const string Entry = Origin + "index.html";
        private const string SecurityHeaders =
            "\r\nContent-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            + "img-src 'self' data:; connect-src 'none'; frame-src 'none'; child-src 'none'; frame-ancestors 'none'; "
            + "form-action 'none'; base-uri 'none'; object-src 'none'; worker-src 'none'"
            + "\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nCache-Control: no-store";
        private readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
        private readonly string profile;
        private readonly bool smoke;
        private readonly Vault vault;
        private readonly Reminders reminders;
        private readonly DiskTransport disk;
        private readonly System.Windows.Forms.Timer smokeTimeout;
        private readonly Dictionary<string, byte[]> assets = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        private bool exit;

        internal int ExitCode { get; private set; }

        internal ShellWindow(string profile, bool smoke)
        {
            this.profile = profile;
            this.smoke = smoke;
            Text = AppName;
            Width = 1200;
            Height = 820;
            MinimumSize = new System.Drawing.Size(336, 400);
            StartPosition = FormStartPosition.CenterScreen;
            if (smoke)
            {
                ExitCode = 4;
                ShowInTaskbar = false;
                Opacity = 0;
                smokeTimeout = new System.Windows.Forms.Timer { Interval = 30000 };
                smokeTimeout.Tick += (sender, args) => Exit();
                smokeTimeout.Start();
            }

            Controls.Add(view);
            AllowDrop = false;
            vault = new Vault(profile);
            reminders = new Reminders(this, profile, smoke);
            disk = new DiskTransport(vault, smoke);
            Shown += InitializeBrowser;
        }

        internal static JavaScriptSerializer Json()
        {
            return new JavaScriptSerializer { MaxJsonLength = 6 * 8 * 1024 * 1024 + 4096, RecursionLimit = 32 };
        }

        private async void InitializeBrowser(object sender, EventArgs args)
        {
            try
            {
                string packaged = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "web");
                foreach (string asset in Directory.EnumerateFiles(packaged))
                {
                    string name = Path.GetFileName(asset);
                    string extension = Path.GetExtension(name);
                    if (name == "index.html" || extension == ".css" || extension == ".js")
                        assets.Add(Origin + Uri.EscapeDataString(name), File.ReadAllBytes(asset));
                }
                if (!assets.ContainsKey(Entry))
                    throw new FileNotFoundException();

                var options = new CoreWebView2EnvironmentOptions("--disable-background-networking");
                var browser = await CoreWebView2Environment.CreateAsync(null, Path.Combine(profile, "WebView2"), options);
                await view.EnsureCoreWebView2Async(browser);
                Configure(view.CoreWebView2);
                if (smoke)
                    view.CoreWebView2.NavigationCompleted += RunSmoke;
                view.CoreWebView2.Navigate(Entry);
            }
            catch (Exception exception)
            {
                FailStartup(exception);
            }
        }

        private void Configure(CoreWebView2 core)
        {
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreDefaultScriptDialogsEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsBuiltInErrorPageEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            view.AllowExternalDrop = false;
            core.NavigationStarting += (sender, args) => args.Cancel = args.Uri != Entry;
            core.FrameNavigationStarting += (sender, args) => args.Cancel = true;
            core.NewWindowRequested += (sender, args) => args.Handled = true;
            core.LaunchingExternalUriScheme += (sender, args) => args.Cancel = true;
            core.DownloadStarting += (sender, args) => { args.Cancel = true; args.Handled = true; };
            core.PermissionRequested += (sender, args) => args.State = CoreWebView2PermissionState.Deny;
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested += ServeAsset;
            core.WebMessageReceived += Receive;
        }

        private void ServeAsset(object sender, CoreWebView2WebResourceRequestedEventArgs args)
        {
            var environment = ((CoreWebView2)sender).Environment;
            string url = args.Request.Uri;
            byte[] data;
            if (args.Request.Method != "GET" || !assets.TryGetValue(url, out data))
            {
                args.Response = environment.CreateWebResourceResponse(null, 403, "Forbidden", SecurityHeaders.TrimStart('\r', '\n'));
                return;
            }

            string mime = url.EndsWith(".js", StringComparison.Ordinal) ? "text/javascript"
                : url.EndsWith(".css", StringComparison.Ordinal) ? "text/css" : "text/html";
            args.Response = environment.CreateWebResourceResponse(new MemoryStream(data, false), 200, "OK",
                "Content-Type: " + mime + "; charset=utf-8" + SecurityHeaders);
        }

        private async void Receive(object sender, CoreWebView2WebMessageReceivedEventArgs args)
        {
            var core = (CoreWebView2)sender;
            if (args.Source != Entry || core.Source != Entry)
                return;
            var json = Json();
            string id;
            Dictionary<string, object> request;
            try
            {
                request = json.DeserializeObject(args.WebMessageAsJson) as Dictionary<string, object>;
                if (request == null)
                    return;
                id = LocalState.RequiredString(request, "id");
            }
            catch (Exception)
            {
                return;
            }

            if (id.Length == 0 || id.Length > 256)
                return;
            object reply;
            try
            {
                string operation = LocalState.RequiredString(request, "op");
                object body;
                if (!request.TryGetValue("args", out body) || !(body is Dictionary<string, object>))
                    throw new HostError(HostError.Invalid);
                var fields = (Dictionary<string, object>)body;
                if (smoke && operation == "smoke.complete")
                {
                    object code;
                    ExitCode = fields.TryGetValue("code", out code) && code is int && (int)code >= 0 && (int)code <= 29 ? (int)code : 5;
                    Exit();
                    return;
                }
                object value = operation.StartsWith("disk.", StringComparison.Ordinal)
                    ? await Task.Run(() => disk.Handle(operation, fields))
                    : LocalOperation(operation, fields);
                reply = new { id, ok = true, value };
            }
            catch (HostError exception)
            {
                reply = new { id, ok = false, error = exception.Message };
            }
            catch (Exception)
            {
                string error = "Не удалось выполнить операцию. Попробуй ещё раз.";
                reply = new { id, ok = false, error };
            }

            if (!exit && core.Source == Entry)
                core.PostWebMessageAsJson(json.Serialize(reply));
        }

        private object LocalOperation(string operation, Dictionary<string, object> args)
        {
            switch (operation)
            {
                case "info":
                    return new { platform = "windows", notifications = true };
                case "notifications.request":
                    return true;
                case "notifications.replace":
                    return reminders.Replace(args);
                case "vault.get":
                    return vault.Read(LocalState.VaultKey(args));
                case "vault.set":
                    object value;
                    if (!args.TryGetValue("value", out value) || (value != null && !(value is string)))
                        throw new HostError(HostError.Invalid);
                    vault.Write(LocalState.VaultKey(args), (string)value);
                    return true;
                default:
                    throw new HostError("Неизвестная операция.");
            }
        }

        private async void RunSmoke(object sender, CoreWebView2NavigationCompletedEventArgs args)
        {
            try
            {
                if (!args.IsSuccess || view.CoreWebView2.Source != Entry)
                    throw new InvalidOperationException();
                if (!DiskTransport.ValidTransferUrl(new Uri("https://up.disk.yandex.net/file?q=sample"))
                    || DiskTransport.ValidTransferUrl(new Uri("https://up.yandex.ru.invalid/file"))
                    || DiskTransport.ValidTransferUrl(new Uri("https://up.yandex.ru@invalid.example/file"))
                    || DiskTransport.ValidTransferUrl(new Uri("http://up.yandex.com/file"))
                    || DiskTransport.ValidTransferUrl(new Uri("https://up.yandex.com:8443/file")))
                {
                    ExitCode = 6;
                    Exit();
                    return;
                }
                using (var script = new StreamReader(typeof(ShellWindow).Assembly.GetManifestResourceStream("LifeDiary.Smoke.js")))
                    await view.CoreWebView2.ExecuteScriptAsync(script.ReadToEnd());
            }
            catch (Exception exception)
            {
                FailStartup(exception);
            }
        }

        private void FailStartup(Exception exception)
        {
            ExitCode = 3;
            if (smoke)
                Console.Error.WriteLine(exception.GetType().Name + " " + exception.HResult.ToString("X8"));
            else
                MessageBox.Show(this, "Не удалось открыть интерфейс. Проверь файлы приложения и установленный Microsoft Edge WebView2 Runtime.",
                    AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Exit();
        }

        internal void OpenFromTray()
        {
            Show();
            if (WindowState == FormWindowState.Minimized)
                WindowState = FormWindowState.Normal;
            Activate();
        }

        internal void Exit()
        {
            exit = true;
            Close();
        }

        protected override void OnFormClosing(FormClosingEventArgs args)
        {
            base.OnFormClosing(args);
            if (!smoke && !exit && args.CloseReason == CloseReason.UserClosing)
            {
                args.Cancel = true;
                Hide();
                return;
            }
            exit = true;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (smokeTimeout != null)
                    smokeTimeout.Dispose();
                if (reminders != null)
                    reminders.Dispose();
                if (disk != null)
                    disk.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
