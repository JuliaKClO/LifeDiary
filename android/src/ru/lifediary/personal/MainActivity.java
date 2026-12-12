package ru.lifediary.personal;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.CookieManager;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.ServiceWorkerController;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://diary.local";
    private static final String ENTRY = ORIGIN + "/index.html";
    private static final int NOTIFICATION_REQUEST = 1;
    // A JSON escape can represent one byte of an 8 MiB UTF-8 payload in six characters.
    private static final int MAX_REQUEST_CHARS = Disk.MAX_FILE_BYTES * 6 + 4096;
    private static final ExecutorService DISK_IO = Executors.newSingleThreadExecutor();
    private static final ExecutorService VAULT_IO = Executors.newSingleThreadExecutor();

    private WebView web;
    private WebMessagePort session;
    private WebMessagePort permissionPort;
    private String permissionId;
    private Disk disk;
    private Vault vault;
    private Reminders reminders;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        vault = new Vault(getApplicationContext());
        disk = new Disk(vault);
        reminders = new Reminders(this);
        web = new WebView(this);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        ServiceWorkerController.getInstance().getServiceWorkerWebSettings().setBlockNetworkLoads(true);
        CookieManager.getInstance().setAcceptCookie(false);
        web.setDownloadListener((url, agent, disposition, type, length) -> {});
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override public android.webkit.WebResourceResponse shouldInterceptRequest(
                    WebView view, WebResourceRequest request) {
                return Assets.respond(getAssets(), request);
            }

            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                closeSession();
                if (!ENTRY.equals(url)) view.stopLoading();
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (web != view || session != null || !ENTRY.equals(url) || !ENTRY.equals(view.getUrl())) return;
                WebMessagePort[] ports = view.createWebMessageChannel();
                session = ports[0];
                session.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                    @Override public void onMessage(WebMessagePort port, WebMessage message) {
                        if (isCurrent(port)) receive(port, message.getData());
                    }
                });
                view.postWebMessage(new WebMessage("life-diary-native-v1", new WebMessagePort[]{ports[1]}),
                        Uri.parse(ORIGIN));
            }
        });
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        if (Build.VERSION.SDK_INT >= 35) {
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                android.graphics.Insets edges = insets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(edges.left, edges.top, edges.right, edges.bottom);
                return WindowInsets.CONSUMED;
            });
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) {
                int lightBars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                        | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                controller.setSystemBarsAppearance(lightBars, lightBars);
            }
        }
        setContentView(root);
        web.loadUrl(ENTRY);
    }

    private boolean isCurrent(WebMessagePort port) {
        return port != null && port == session && web != null && ENTRY.equals(web.getUrl());
    }

    private void closeSession() {
        if (session != null) {
            session.close();
            session = null;
        }
    }

    @Override protected void onDestroy() {
        closeSession();
        if (web != null) {
            ((FrameLayout) web.getParent()).removeView(web);
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }

    @Override protected void onResume() {
        super.onResume();
        reminders.restore();
    }

    private void receive(WebMessagePort port, String raw) {
        if (raw == null || raw.length() > MAX_REQUEST_CHARS) return;
        String id = null;
        try {
            JSONTokener parser = new JSONTokener(raw);
            Object value = parser.nextValue();
            if (!(value instanceof JSONObject) || parser.nextClean() != 0) return;
            JSONObject message = (JSONObject) value;
            id = requireString(message, "id");
            if (id.isEmpty() || id.length() > 128) return;
            String operation = requireString(message, "op");
            JSONObject args = message.getJSONObject("args");
            switch (operation) {
                case "info":
                    respond(port, id, new JSONObject().put("platform", "android").put("notifications", reminders.enabled()));
                    break;
                case "notifications.request":
                    requestNotifications(port, id);
                    break;
                case "notifications.replace":
                    respond(port, id, reminders.replace(args.getJSONArray("items")));
                    break;
                case "vault.get":
                case "vault.set":
                    process(VAULT_IO, port, id, () -> vault.access(operation, args), "Не удалось открыть хранилище устройства.");
                    break;
                case "disk.authorize":
                    String clientId = requireString(args, "clientId");
                    if (!clientId.matches("[a-zA-Z0-9]{32}")) throw new JSONException("Invalid OAuth client ID");
                    openOAuthPage(clientId);
                    respond(port, id, true);
                    break;
                case "disk.status":
                case "disk.connect":
                case "disk.disconnect":
                case "disk.list":
                case "disk.read":
                case "disk.write":
                    process(DISK_IO, port, id, () -> disk.perform(operation, args), "Не удалось обратиться к Яндекс Диску.");
                    break;
                default:
                    fail(port, id, "Неизвестная операция.");
            }
        } catch (JSONException exception) {
            if (id != null && id.length() <= 128) fail(port, id, "Некорректный запрос.");
        } catch (IOException | RuntimeException exception) {
            if (id != null) fail(port, id, "Не удалось выполнить операцию на устройстве.");
        }
    }

    private void openOAuthPage(String clientId) {
        Intent selector = new Intent(Intent.ACTION_VIEW, Uri.fromParts("https", "", null))
                .addCategory(Intent.CATEGORY_BROWSABLE);
        Intent link = new Intent(Intent.ACTION_VIEW, Uri.parse(
                "https://oauth.yandex.ru/authorize?response_type=token&client_id=" + clientId))
                .addCategory(Intent.CATEGORY_BROWSABLE);
        link.setSelector(selector);
        startActivity(link);
    }

    private void requestNotifications(WebMessagePort port, String id) {
        if (Build.VERSION.SDK_INT < 33 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED) {
            respond(port, id, reminders.enabled());
            return;
        }
        if (permissionId != null) {
            fail(port, id, "Ожидается ответ на запрос разрешения.");
            return;
        }
        permissionPort = port;
        permissionId = id;
        try {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION_REQUEST);
        } catch (RuntimeException exception) {
            permissionPort = null;
            permissionId = null;
            throw exception;
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code != NOTIFICATION_REQUEST || permissionId == null) return;
        reminders.restore();
        respond(permissionPort, permissionId, reminders.enabled());
        permissionPort = null;
        permissionId = null;
    }

    static String requireString(JSONObject object, String key) throws JSONException {
        Object value = object.get(key);
        if (!(value instanceof String)) throw new JSONException("Invalid string");
        return (String) value;
    }

    private interface Operation {
        Object run() throws Exception;
    }

    private void process(ExecutorService executor, WebMessagePort port, String id, Operation operation, String fallback) {
        executor.execute(() -> {
            try {
                Object value = operation.run();
                runOnUiThread(() -> respond(port, id, value));
            } catch (Disk.RequestException exception) {
                runOnUiThread(() -> fail(port, id, exception.getMessage()));
            } catch (JSONException exception) {
                runOnUiThread(() -> fail(port, id, "Некорректный запрос."));
            } catch (Exception exception) {
                runOnUiThread(() -> fail(port, id, fallback));
            }
        });
    }

    private void respond(WebMessagePort port, String id, Object value) {
        send(port, id, true, "value", value == null ? JSONObject.NULL : value);
    }

    private void fail(WebMessagePort port, String id, String error) {
        send(port, id, false, "error", error);
    }

    private void send(WebMessagePort port, String id, boolean ok, String field, Object value) {
        if (!isCurrent(port)) return;
        try {
            JSONObject reply = new JSONObject().put("id", id).put("ok", ok).put(field, value);
            port.postMessage(new WebMessage(reply.toString()));
        } catch (JSONException | IllegalStateException ignored) {
            // A navigation or a closed renderer can make a pending reply undeliverable.
        }
    }
}
