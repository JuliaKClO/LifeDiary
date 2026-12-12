package ru.lifediary.personal;

import android.net.Uri;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URI;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

import javax.net.ssl.HttpsURLConnection;

final class Disk {
    static final int MAX_FILE_BYTES = 8 * 1024 * 1024;
    private static final String API = "https://cloud-api.yandex.net/v1/disk/resources";
    private static final int PAGE_SIZE = 200;
    private static final int METADATA_BYTES = 1024 * 1024;
    private static final Pattern NAME = Pattern.compile("ld1-[a-zA-Z0-9_-]{1,140}[.]json");
    private static final Pattern TOKEN = Pattern.compile("[!-~]{1,4096}");
    private static final String[] TRANSFER_SUFFIXES = {".yandex.ru", ".yandex.net", ".yandex.com", ".yandexcloud.net"};
    private final Vault vault;

    Disk(Vault vault) {
        this.vault = vault;
    }

    Object perform(String operation, JSONObject args) throws Exception {
        switch (operation) {
            case "disk.status":
                return vault.contains(Vault.DISK_TOKEN);
            case "disk.connect": {
                String token = MainActivity.requireString(args, "token");
                if (!TOKEN.matcher(token).matches()) throw new JSONException("Invalid token");
                JSONObject folder = api(token, "?path=" + Uri.encode("app:/") + "&limit=1&fields=type");
                if (!"dir".equals(folder.getString("type"))) throw new RequestException("Папка приложения недоступна.");
                vault.set(Vault.DISK_TOKEN, token);
                return true;
            }
            case "disk.disconnect":
                vault.set(Vault.DISK_TOKEN, null);
                return true;
            case "disk.list":
                return list(token());
            case "disk.read": {
                String path = filePath(args);
                URI href = transferLink(token(), "/download?path=" + path);
                return utf8(transfer(href, null));
            }
            case "disk.write": {
                String path = filePath(args);
                String text = MainActivity.requireString(args, "text");
                if (text.length() > MAX_FILE_BYTES) throw tooLarge();
                byte[] body = text.getBytes(StandardCharsets.UTF_8);
                if (body.length > MAX_FILE_BYTES) throw tooLarge();
                URI href = transferLink(token(), "/upload?overwrite=false&path=" + path);
                transfer(href, body);
                return true;
            }
            default:
                throw new JSONException("Unknown operation");
        }
    }

    private String token() throws Exception {
        String token = vault.get(Vault.DISK_TOKEN);
        if (token == null) throw new RequestException("Подключи Яндекс Диск.");
        return token;
    }

    private static String filePath(JSONObject args) throws JSONException {
        String name = MainActivity.requireString(args, "name");
        if (!NAME.matcher(name).matches()) throw new JSONException("Invalid file name");
        return Uri.encode("app:/" + name);
    }

    private static JSONArray list(String token) throws Exception {
        Set<String> names = new LinkedHashSet<>();
        long offset = 0;
        while (true) {
            JSONObject folder = api(token, "?path=" + Uri.encode("app:/") + "&limit=" + PAGE_SIZE + "&offset=" + offset
                    + "&fields=_embedded.items.name,_embedded.items.type,_embedded.total");
            JSONObject embedded = folder.getJSONObject("_embedded");
            JSONArray items = embedded.getJSONArray("items");
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.getJSONObject(i);
                String name = item.getString("name");
                if ("file".equals(item.getString("type")) && NAME.matcher(name).matches()) names.add(name);
            }
            offset += items.length();
            if (items.length() == 0 || offset >= embedded.getLong("total")) return new JSONArray(names);
        }
    }

    private static URI transferLink(String token, String query) throws Exception {
        return new URI(api(token, query).getString("href"));
    }

    private static JSONObject api(String token, String query) throws Exception {
        HttpsURLConnection connection = open(new URL(API + query));
        try {
            connection.setRequestProperty("Authorization", "OAuth " + token);
            int status = connection.getResponseCode();
            requireSuccess(status);
            return new JSONObject(utf8(read(connection, METADATA_BYTES)));
        } finally {
            connection.disconnect();
        }
    }

    private static byte[] transfer(URI href, byte[] body) throws Exception {
        URI target = href;
        for (int redirect = 0; redirect <= 3; redirect++) {
            if (!allowedTransfer(target)) throw new RequestException("Яндекс Диск вернул недопустимую ссылку.");
            HttpsURLConnection connection = open(target.toURL());
            try {
                if (body != null) {
                    connection.setRequestMethod("PUT");
                    connection.setDoOutput(true);
                    connection.setRequestProperty("Content-Type", "application/json");
                    connection.setFixedLengthStreamingMode(body.length);
                    try (OutputStream output = connection.getOutputStream()) {
                        output.write(body);
                    }
                }
                int status = connection.getResponseCode();
                if (status == 307 || status == 308 || (body == null && (status == 301 || status == 302 || status == 303))) {
                    String location = connection.getHeaderField("Location");
                    if (location == null) break;
                    target = target.resolve(new URI(location));
                    continue;
                }
                requireSuccess(status);
                return body == null ? read(connection, MAX_FILE_BYTES) : null;
            } finally {
                connection.disconnect();
            }
        }
        throw new RequestException("Яндекс Диск вернул недопустимую ссылку.");
    }

    static boolean allowedTransfer(URI target) {
        String host = target.getHost();
        if (!"https".equalsIgnoreCase(target.getScheme()) || host == null || target.getRawUserInfo() != null
                || target.getRawFragment() != null || (target.getPort() != -1 && target.getPort() != 443)) return false;
        String lowerHost = host.toLowerCase(Locale.ROOT);
        for (String suffix : TRANSFER_SUFFIXES) {
            if (lowerHost.endsWith(suffix) && lowerHost.length() > suffix.length()) return true;
        }
        return false;
    }

    private static HttpsURLConnection open(URL url) throws IOException {
        HttpsURLConnection connection = (HttpsURLConnection) url.openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(12000);
        connection.setReadTimeout(18000);
        connection.setUseCaches(false);
        return connection;
    }

    private static byte[] read(HttpsURLConnection connection, int limit) throws IOException {
        if (connection.getContentLengthLong() > limit) throw tooLarge();
        try (InputStream input = connection.getInputStream(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[8192];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (count > limit - output.size()) throw tooLarge();
                output.write(buffer, 0, count);
            }
            return output.toByteArray();
        }
    }

    private static String utf8(byte[] bytes) throws IOException {
        return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
    }

    private static void requireSuccess(int status) throws RequestException {
        if (status >= 200 && status < 300) return;
        if (status == 401 || status == 403) throw new RequestException("Яндекс Диск не разрешил доступ.");
        if (status == 404) throw new RequestException("Файл на Яндекс Диске не найден.");
        if (status == 409 || status == 412) throw new RequestException("Файл на Яндекс Диске уже существует.");
        throw new RequestException("Яндекс Диск не выполнил запрос.");
    }

    private static RequestException tooLarge() {
        return new RequestException("Размер ответа или файла превышает предел.");
    }

    static final class RequestException extends IOException {
        RequestException(String message) {
            super(message);
        }
    }
}
