using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Windows.Forms;

namespace LifeDiary
{
    internal sealed class HostError : Exception
    {
        internal const string Invalid = "Некорректные данные запроса.";

        internal HostError(string message) : base(message) { }
    }

    internal static class LocalState
    {
        internal static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);

        internal static void Write(string path, byte[] contents)
        {
            string temporary = path + ".tmp";
            try
            {
                using (var stream = new FileStream(temporary, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    stream.Write(contents, 0, contents.Length);
                    stream.Flush(true);
                }
                if (File.Exists(path))
                    File.Replace(temporary, path, null);
                else
                    File.Move(temporary, path);
            }
            finally
            {
                File.Delete(temporary);
            }
        }

        internal static string RequiredString(Dictionary<string, object> values, string name)
        {
            object value;
            if (!values.TryGetValue(name, out value) || !(value is string))
                throw new HostError(HostError.Invalid);
            return (string)value;
        }

        internal static string VaultKey(Dictionary<string, object> values)
        {
            string key = RequiredString(values, "key");
            if (key != "recovery" && key != "pendingPair")
                throw new HostError(HostError.Invalid);
            return key;
        }
    }

    internal sealed class Vault
    {
        private readonly string directory;

        internal Vault(string profile)
        {
            directory = Path.Combine(profile, "vault");
            Directory.CreateDirectory(directory);
        }

        internal string Read(string key)
        {
            string path = Path.Combine(directory, key);
            if (!File.Exists(path))
                return null;
            byte[] data = ProtectedData.Unprotect(File.ReadAllBytes(path), null, DataProtectionScope.CurrentUser);
            return LocalState.Utf8.GetString(data);
        }

        internal void Write(string key, string value)
        {
            string path = Path.Combine(directory, key);
            if (value == null)
                File.Delete(path);
            else
                LocalState.Write(path, ProtectedData.Protect(LocalState.Utf8.GetBytes(value), null, DataProtectionScope.CurrentUser));
        }
    }

    internal sealed class Reminders : IDisposable
    {
        private static readonly DateTime Epoch = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        private readonly string path;
        private readonly Timer timer = new Timer { Interval = 1000 };
        private readonly ContextMenuStrip menu;
        private readonly NotifyIcon icon;
        private Dictionary<string, Reminder> items = new Dictionary<string, Reminder>(StringComparer.Ordinal);

        internal sealed class Reminder
        {
            public string id { get; set; }
            public string title { get; set; }
            public long at { get; set; }
            public bool delivered { get; set; }
        }

        internal Reminders(ShellWindow owner, string profile, bool smoke)
        {
            path = Path.Combine(profile, "reminders.json");
            if (File.Exists(path))
            {
                var existing = ShellWindow.Json().Deserialize<Reminder[]>(File.ReadAllText(path, LocalState.Utf8));
                items = existing.ToDictionary(item => item.id, StringComparer.Ordinal);
            }
            if (smoke)
                return;
            menu = new ContextMenuStrip();
            menu.Items.Add("Открыть", null, (sender, args) => owner.OpenFromTray());
            menu.Items.Add("Выход", null, (sender, args) => owner.Exit());
            icon = new NotifyIcon
            {
                Icon = SystemIcons.Application,
                Text = ShellWindow.AppName,
                ContextMenuStrip = menu,
                Visible = true
            };
            icon.DoubleClick += (sender, args) => owner.OpenFromTray();
            icon.BalloonTipClicked += (sender, args) => owner.OpenFromTray();
            timer.Tick += (sender, args) => Deliver();
            timer.Start();
        }

        internal int Replace(Dictionary<string, object> args)
        {
            object value;
            if (!args.TryGetValue("items", out value) || !(value is IList))
                throw new HostError(HostError.Invalid);

            var replacement = new Dictionary<string, Reminder>(StringComparer.Ordinal);
            var entries = (IList)value;
            long now = (long)(DateTime.UtcNow - Epoch).TotalMilliseconds;
            foreach (object entry in entries)
            {
                var fields = entry as Dictionary<string, object>;
                object rawAt;
                long at;
                if (fields == null || !fields.TryGetValue("at", out rawAt)
                    || !(rawAt is int || rawAt is long || rawAt is decimal || rawAt is double)
                    || !long.TryParse(Convert.ToString(rawAt, CultureInfo.InvariantCulture), NumberStyles.None, CultureInfo.InvariantCulture, out at)
                    || at > 253402300799999L)
                    throw new HostError(HostError.Invalid);
                string id = LocalState.RequiredString(fields, "id");
                string title = LocalState.RequiredString(fields, "title");
                var reminder = new Reminder { id = id, title = title, at = at };
                Reminder previous;
                bool known = items.TryGetValue(id, out previous) && previous.at == at;
                if (at <= now && !known)
                {
                    replacement.Remove(id);
                    continue;
                }
                reminder.delivered = known && previous.delivered;
                replacement[id] = reminder;
            }
            Save(replacement);
            items = replacement;
            return replacement.Values.Count(item => !item.delivered);
        }

        private void Save(Dictionary<string, Reminder> reminders)
        {
            byte[] bytes = LocalState.Utf8.GetBytes(ShellWindow.Json().Serialize(reminders.Values.ToArray()));
            LocalState.Write(path, bytes);
        }

        private void Deliver()
        {
            long now = (long)(DateTime.UtcNow - Epoch).TotalMilliseconds;
            var due = items.Values.Where(item => !item.delivered && item.at <= now).OrderBy(item => item.at).ToArray();
            if (due.Length == 0)
                return;
            foreach (Reminder item in due)
                item.delivered = true;
            try
            {
                Save(items);
            }
            catch (IOException)
            {
                foreach (Reminder item in due)
                    item.delivered = false;
                return;
            }
            catch (UnauthorizedAccessException)
            {
                foreach (Reminder item in due)
                    item.delivered = false;
                return;
            }
            string title = due[0].title.Replace('\0', ' ');
            if (title.Length > 160)
                title = title.Substring(0, 160);
            if (string.IsNullOrWhiteSpace(title))
                title = "Запланировано напоминание.";
            if (due.Length > 1)
                title += "\nДругие напоминания: " + (due.Length - 1).ToString(CultureInfo.CurrentCulture);
            icon.ShowBalloonTip(10000, ShellWindow.AppName, title, ToolTipIcon.Info);
        }

        public void Dispose()
        {
            timer.Dispose();
            if (icon != null)
                icon.Dispose();
            if (menu != null)
                menu.Dispose();
        }
    }
}
