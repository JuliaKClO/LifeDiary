package ru.lifediary.personal;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayOutputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;

final class Assets {
    private static final String ENTRY = "index.html";
    private static final String BOOTSTRAP = "native-bridge.js";
    private static final String BOOTSTRAP_URL = "/_android_bridge.js";
    private static final Pattern HEAD = Pattern.compile("<head\\s*>", Pattern.CASE_INSENSITIVE);
    private static final Pattern RESOURCE = Pattern.compile("/[a-zA-Z0-9_-]+(?:/[a-zA-Z0-9_-]+)*[.][a-zA-Z0-9]+");
    private static final String CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            + "img-src 'self' data:; font-src 'self'; connect-src 'none'; "
            + "frame-src 'none'; frame-ancestors 'none'; worker-src 'none'; base-uri 'none'; form-action 'none'";

    static WebResourceResponse respond(AssetManager assets, WebResourceRequest request) {
        Uri url = request.getUrl();
        String path = url.getEncodedPath();
        if (!"https".equals(url.getScheme()) || !"diary.local".equals(url.getEncodedAuthority())
                || !"GET".equals(request.getMethod()) || url.getEncodedQuery() != null
                || path == null || !RESOURCE.matcher(path).matches()) {
            return blocked(403, "Forbidden");
        }
        String name = path.substring(1);
        if (request.isForMainFrame() != ENTRY.equals(name)) return blocked(403, "Forbidden");
        String type = mime(name);
        if (type == null) return blocked(403, "Forbidden");
        try {
            InputStream stream;
            if (request.isForMainFrame()) {
                stream = document(assets);
            } else {
                stream = assets.open(BOOTSTRAP_URL.equals(path) ? BOOTSTRAP : "web/" + name);
            }
            return new WebResourceResponse(type, type.startsWith("text/") || "application/javascript".equals(type)
                    ? "UTF-8" : null, 200, "OK", headers(), stream);
        } catch (IOException exception) {
            return blocked(404, "Not Found");
        }
    }

    private static InputStream document(AssetManager assets) throws IOException {
        try (InputStream input = assets.open("web/" + ENTRY); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            String html = new String(output.toByteArray(), StandardCharsets.UTF_8);
            String prepared = HEAD.matcher(html).replaceFirst("$0<script src=\"" + BOOTSTRAP_URL + "\"></script>");
            if (html.equals(prepared)) throw new IOException("Missing document head");
            return new ByteArrayInputStream(prepared.getBytes(StandardCharsets.UTF_8));
        }
    }

    private static WebResourceResponse blocked(int status, String reason) {
        return new WebResourceResponse("text/plain", "UTF-8", status, reason, headers(),
                new ByteArrayInputStream(new byte[0]));
    }

    private static Map<String, String> headers() {
        Map<String, String> headers = new HashMap<>();
        headers.put("Content-Security-Policy", CSP);
        headers.put("X-Content-Type-Options", "nosniff");
        headers.put("Cache-Control", "no-store");
        return headers;
    }

    private static String mime(String name) {
        switch (name.substring(name.lastIndexOf('.') + 1)) {
            case "html": return "text/html";
            case "css": return "text/css";
            case "js": return "application/javascript";
            case "json": return "application/json";
            case "svg": return "image/svg+xml";
            case "png": return "image/png";
            case "jpg":
            case "jpeg": return "image/jpeg";
            case "webp": return "image/webp";
            case "ico": return "image/x-icon";
            case "woff2": return "font/woff2";
            default: return null;
        }
    }
}
