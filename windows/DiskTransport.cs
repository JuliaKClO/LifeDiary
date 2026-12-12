using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace LifeDiary
{
    internal sealed class DiskTransport : IDisposable
    {
        private const string Api = "https://cloud-api.yandex.net/v1/disk/resources";
        private const string TokenKey = "diskToken";
        private const int FileLimit = 8 * 1024 * 1024;
        private const int ApiLimit = 1024 * 1024;
        private const string DiskError = "Яндекс Диск не ответил или операция недоступна.";
        private const string SizeError = "Размер файла превышает 8 МиБ.";
        private static readonly Regex FileName = new Regex(@"\Ald1-[a-zA-Z0-9_-]{1,140}[.]json\z", RegexOptions.CultureInvariant);
        private static readonly Regex ClientId = new Regex(@"\A[a-zA-Z0-9]{32}\z", RegexOptions.CultureInvariant);
        private static readonly Regex OAuthToken = new Regex(@"\A[a-zA-Z0-9_.~+/=-]{1,4096}\z", RegexOptions.CultureInvariant);
        private static readonly string[] Domains = { ".yandex.ru", ".yandex.net", ".yandex.com", ".yandexcloud.net" };
        private readonly Vault vault;
        private readonly bool smoke;
        private readonly SemaphoreSlim queue = new SemaphoreSlim(1);
        private readonly HttpClient client = new HttpClient(new HttpClientHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false,
            AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate
        });

        internal DiskTransport(Vault vault, bool smoke)
        {
            this.vault = vault;
            this.smoke = smoke;
        }

        internal async Task<object> Handle(string operation, Dictionary<string, object> args)
        {
            using (var deadline = new CancellationTokenSource(TimeSpan.FromSeconds(90)))
            {
                var cancellation = deadline.Token;
                await queue.WaitAsync(cancellation).ConfigureAwait(false);
                try
                {
                    switch (operation)
                    {
                        case "disk.status":
                            return vault.Read(TokenKey) != null;
                        case "disk.connect":
                            await Connect(LocalState.RequiredString(args, "token"), cancellation).ConfigureAwait(false);
                            return true;
                        case "disk.disconnect":
                            vault.Write(TokenKey, null);
                            return true;
                        case "disk.list":
                            return await List(ConnectedToken(), cancellation).ConfigureAwait(false);
                        case "disk.read":
                            return await Read(CheckedName(args), ConnectedToken(), cancellation).ConfigureAwait(false);
                        case "disk.write":
                            await Write(CheckedName(args), LocalState.RequiredString(args, "text"), ConnectedToken(), cancellation).ConfigureAwait(false);
                            return true;
                        case "disk.authorize":
                            Authorize(LocalState.RequiredString(args, "clientId"));
                            return true;
                        default:
                            throw new HostError("Неизвестная операция.");
                    }
                }
                finally
                {
                    queue.Release();
                }
            }
        }

        private static string CheckedName(Dictionary<string, object> args)
        {
            string name = LocalState.RequiredString(args, "name");
            if (!FileName.IsMatch(name))
                throw new HostError("Недопустимое имя файла.");
            return name;
        }

        private void Authorize(string clientId)
        {
            if (!ClientId.IsMatch(clientId))
                throw new HostError("Идентификатор приложения должен содержать 32 буквы латиницы или цифры.");
            RequireNetwork();
            var start = new ProcessStartInfo("https://oauth.yandex.ru/authorize?response_type=token&client_id=" + clientId)
            {
                UseShellExecute = true
            };
            using (Process.Start(start)) { }
        }

        private void RequireNetwork()
        {
            if (smoke)
                throw new HostError("Сеть отключена в тестовом режиме.");
        }

        private string ConnectedToken()
        {
            RequireNetwork();
            string token = vault.Read(TokenKey);
            if (token == null)
                throw new HostError("Подключи Яндекс Диск.");
            return token;
        }

        private async Task Connect(string token, CancellationToken cancellation)
        {
            if (!OAuthToken.IsMatch(token))
                throw new HostError("Некорректный токен Яндекс Диска.");
            RequireNetwork();
            await ListPage(1, 0, token, cancellation).ConfigureAwait(false);
            vault.Write(TokenKey, token);
        }

        private async Task<Dictionary<string, object>> ListPage(int limit, int offset, string token, CancellationToken cancellation)
        {
            string url = Api + "?path=app%3A%2F&limit=" + limit.ToString(CultureInfo.InvariantCulture)
                + "&offset=" + offset.ToString(CultureInfo.InvariantCulture) + "&sort=name";
            var root = await ApiGet(url, token, cancellation).ConfigureAwait(false);
            var embedded = Property(root, "_embedded") as Dictionary<string, object>;
            if (!Equals(Property(root, "type"), "dir") || embedded == null || !(Property(embedded, "items") is IList))
                throw new HostError(DiskError);
            return embedded;
        }

        private async Task<string[]> List(string token, CancellationToken cancellation)
        {
            const int limit = 100;
            var names = new HashSet<string>(StringComparer.Ordinal);
            int offset = 0;
            while (true)
            {
                var page = await ListPage(limit, offset, token, cancellation).ConfigureAwait(false);
                var entries = (IList)Property(page, "items");
                foreach (object entry in entries)
                {
                    var file = entry as Dictionary<string, object>;
                    string name = Property(file, "name") as string;
                    if (name != null && name.StartsWith("ld1-", StringComparison.Ordinal) && Equals(Property(file, "type"), "file"))
                        names.Add(name);
                }

                offset = checked(offset + entries.Count);
                object total = Property(page, "total");
                if (entries.Count == 0 || (total is int && offset >= (int)total) || (total == null && entries.Count < limit))
                    return names.OrderBy(name => name, StringComparer.Ordinal).ToArray();
            }
        }

        private async Task<string> Read(string name, string token, CancellationToken cancellation)
        {
            Uri url = await TransferUrl("download", "GET", name, token, cancellation).ConfigureAwait(false);
            using (var request = new HttpRequestMessage(HttpMethod.Get, url))
            using (var response = await Send(request, cancellation).ConfigureAwait(false))
            {
                return await ReadText(response, FileLimit, SizeError, cancellation).ConfigureAwait(false);
            }
        }

        private async Task Write(string name, string text, string token, CancellationToken cancellation)
        {
            if (LocalState.Utf8.GetByteCount(text) > FileLimit)
                throw new HostError(SizeError);
            Uri url = await TransferUrl("upload", "PUT", name, token, cancellation).ConfigureAwait(false);
            using (var request = new HttpRequestMessage(HttpMethod.Put, url))
            {
                request.Content = new ByteArrayContent(LocalState.Utf8.GetBytes(text));
                request.Content.Headers.ContentType = new MediaTypeHeaderValue("application/json") { CharSet = "utf-8" };
                using (await Send(request, cancellation).ConfigureAwait(false)) { }
            }
        }

        private async Task<Uri> TransferUrl(string endpoint, string method, string name, string token, CancellationToken cancellation)
        {
            string url = Api + "/" + endpoint + "?path=" + Uri.EscapeDataString("app:/" + name);
            if (method == "PUT")
                url += "&overwrite=false";
            var response = await ApiGet(url, token, cancellation).ConfigureAwait(false);
            Uri transfer;
            if (Equals(Property(response, "templated"), true) || !Equals(Property(response, "method"), method)
                || !Uri.TryCreate(Property(response, "href") as string, UriKind.Absolute, out transfer)
                || !ValidTransferUrl(transfer))
                throw new HostError("Получена недопустимая ссылка Яндекс Диска.");
            return transfer;
        }

        internal static bool ValidTransferUrl(Uri uri)
        {
            return uri.Scheme == Uri.UriSchemeHttps && uri.IsDefaultPort && uri.UserInfo.Length == 0
                && uri.Fragment.Length == 0 && Domains.Any(domain => uri.IdnHost.EndsWith(domain, StringComparison.OrdinalIgnoreCase));
        }

        private async Task<Dictionary<string, object>> ApiGet(string url, string token, CancellationToken cancellation)
        {
            using (var request = new HttpRequestMessage(HttpMethod.Get, url))
            {
                request.Headers.Authorization = new AuthenticationHeaderValue("OAuth", token);
                using (var response = await Send(request, cancellation).ConfigureAwait(false))
                {
                    string body = await ReadText(response, ApiLimit, DiskError, cancellation).ConfigureAwait(false);
                    var result = ShellWindow.Json().DeserializeObject(body) as Dictionary<string, object>;
                    if (result == null)
                        throw new HostError(DiskError);
                    return result;
                }
            }
        }

        private async Task<HttpResponseMessage> Send(HttpRequestMessage request, CancellationToken cancellation)
        {
            HttpResponseMessage response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, cancellation).ConfigureAwait(false);
            if (response.IsSuccessStatusCode)
                return response;
            var status = response.StatusCode;
            response.Dispose();
            switch (status)
            {
                case HttpStatusCode.Conflict:
                    throw new HostError("Файл уже существует на Диске.");
                case HttpStatusCode.Forbidden:
                case HttpStatusCode.Unauthorized:
                    throw new HostError("Проверь токен и доступ к папке приложения на Диске.");
                default:
                    throw new HostError(DiskError);
            }
        }

        private static async Task<string> ReadText(HttpResponseMessage response, int limit, string sizeError, CancellationToken cancellation)
        {
            if (response.Content.Headers.ContentLength > limit)
                throw new HostError(sizeError);
            using (cancellation.Register(response.Dispose))
            using (var source = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
            using (var target = new MemoryStream())
            {
                var buffer = new byte[16384];
                int count;
                while ((count = await source.ReadAsync(buffer, 0, buffer.Length, cancellation).ConfigureAwait(false)) != 0)
                {
                    if (target.Length + count > limit)
                        throw new HostError(sizeError);
                    target.Write(buffer, 0, count);
                }
                return LocalState.Utf8.GetString(target.GetBuffer(), 0, (int)target.Length);
            }
        }

        private static object Property(Dictionary<string, object> dictionary, string key)
        {
            object value;
            return dictionary != null && dictionary.TryGetValue(key, out value) ? value : null;
        }

        public void Dispose()
        {
            client.Dispose();
        }
    }
}
