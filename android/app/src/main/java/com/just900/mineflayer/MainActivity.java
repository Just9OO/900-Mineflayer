package com.just900.mineflayer;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.util.Base64;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** Shows the interface and passes messages between it and the engine. */
public class MainActivity extends Activity implements Engine.Listener {
    private static final int PICK_SAVE = 1;
    private static final int PICK_OPEN = 2;
    private static final int MAX_FILE = 16 * 1024 * 1024;

    private final Handler main = new Handler(Looper.getMainLooper());
    private final StringBuilder queue = new StringBuilder();
    private WebView web;
    private Engine engine;
    private boolean loaded;
    private boolean stopped;
    private String pendingSave;
    private String openKind;
    private String autoConnect; // debug builds only, used by the automated test

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        engine = Engine.get(this);
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0C0D10"));
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setTextZoom(100);
        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        WebView.setWebContentsDebuggingEnabled(debuggable);
        if (debuggable) autoConnect = getIntent().getStringExtra("connect");
        web.addJavascriptInterface(new Bridge(), "Android");
        web.setWebViewClient(new WebViewClient() {
            // server text is shown in this page; it must never be able to navigate elsewhere
            @Override
            @SuppressWarnings("deprecation")
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return true;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                loaded = true;
            }
        });
        setContentView(web);
        engine.addListener(this);
        EngineService.start(this);
        web.loadUrl("file:///android_asset/ui/index.html");
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 0);
        }
    }

    @Override
    protected void onStart() {
        super.onStart();
        EngineService.foreground = true;
        if (stopped) {
            stopped = false;
            EngineService.start(this);
            if (loaded) js("window.__resume && window.__resume()");
        }
    }

    @Override
    protected void onStop() {
        stopped = true;
        EngineService.foreground = false;
        // nothing to draw: stop streaming logs and state to save battery (they are fetched again on return)
        try {
            engine.call("active", new JSONObject().put("active", false));
        } catch (JSONException e) {
            Log.w(Engine.TAG, "bad message", e);
        }
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        engine.removeListener(this);
        web.destroy();
        super.onDestroy();
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("window.__back ? window.__back() : false", handled -> {
            if (!"true".equals(handled)) moveTaskToBack(true);
        });
    }

    private void js(String code) {
        web.evaluateJavascript(code, null);
    }

    private static String safe(String json) {
        return json.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029");
    }

    // engine messages are delivered in small batches so a busy chat does not stall the interface
    @Override
    public void onMessage(String json, JSONObject msg) {
        String ev = msg.optString("ev");
        if ("open".equals(ev)) {
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(msg.optString("url"))));
            } catch (android.content.ActivityNotFoundException e) {
                message("No browser is installed to sign in with.");
            }
            return;
        }
        if ("update-ready".equals(ev)) {
            installUpdate(new File(msg.optString("path")));
            return;
        }
        synchronized (queue) {
            boolean first = queue.length() == 0;
            queue.append("window.__engine(").append(safe(json)).append(");");
            if (first) main.postDelayed(this::flush, 40);
        }
        if (autoConnect != null && "ready".equals(msg.optString("ev"))) {
            final String address = autoConnect;
            autoConnect = null;
            main.postDelayed(() -> {
                try {
                    engine.call("connect", new JSONObject().put("address", address).put("username", "Just900"));
                } catch (JSONException e) {
                    Log.w(Engine.TAG, "bad message", e);
                }
            }, 1000);
        }
    }

    private void flush() {
        String code;
        synchronized (queue) {
            code = queue.toString();
            queue.setLength(0);
        }
        if (loaded && !isDestroyed()) js(code);
    }

    private void message(String text) {
        Toast.makeText(this, text, Toast.LENGTH_SHORT).show();
    }

    /** What the interface may ask the phone to do. */
    private class Bridge {
        @JavascriptInterface
        public void send(String json) {
            engine.send(json);
        }

        @JavascriptInterface
        public void copy(String text) {
            main.post(() -> ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("900 Mineflayer", text)));
        }

        @JavascriptInterface
        public void saveFile(String name, String text) {
            main.post(() -> {
                pendingSave = text;
                Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(name.endsWith(".json") ? "application/json" : "text/plain").putExtra(Intent.EXTRA_TITLE, name);
                pick(intent, PICK_SAVE);
            });
        }

        @JavascriptInterface
        public void openFile(String kind) {
            main.post(() -> {
                openKind = kind;
                pick(new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK_OPEN);
            });
        }

        @JavascriptInterface
        public void appSetting(String key, String value) {
            main.post(() -> apply(key, value));
        }
    }

    private void pick(Intent intent, int code) {
        try {
            startActivityForResult(intent, code);
        } catch (android.content.ActivityNotFoundException e) {
            message("This phone has no file picker.");
        }
    }

    private void apply(String key, String value) {
        android.content.SharedPreferences prefs = getSharedPreferences(EngineService.PREFS, MODE_PRIVATE);
        if (key.equals("notifications") || key.equals("wakeLock")) {
            prefs.edit().putBoolean(key, value.equals("true")).apply();
        } else if (key.equals("theme")) {
            boolean light = value.equals("light");
            Window window = getWindow();
            int bar = Color.parseColor(light ? "#FFFFFF" : "#14161B");
            window.setStatusBarColor(bar);
            window.setNavigationBarColor(Build.VERSION.SDK_INT >= 26 || !light ? bar : Color.BLACK);
            int flags = 0;
            if (light) {
                flags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                if (Build.VERSION.SDK_INT >= 26) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            window.getDecorView().setSystemUiVisibility(flags);
        } else if (key.equals("battery")) {
            try {
                startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch (android.content.ActivityNotFoundException e) {
                message("Open the phone's battery settings and allow this app to run in the background.");
            }
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        Uri uri = data == null ? null : data.getData();
        String text = pendingSave;
        pendingSave = null;
        if (result != RESULT_OK || uri == null) return;
        if (request == PICK_SAVE && text != null) {
            try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                if (out == null) throw new IOException("no stream");
                out.write(text.getBytes(StandardCharsets.UTF_8));
                message("Saved");
            } catch (IOException e) {
                message("Could not save the file");
            }
        } else if (request == PICK_OPEN) {
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                if (in == null) throw new IOException("no stream");
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                byte[] buffer = new byte[65536];
                int n;
                while ((n = in.read(buffer)) > 0) {
                    bytes.write(buffer, 0, n);
                    if (bytes.size() > MAX_FILE) throw new IOException("too large");
                }
                String content = "schematic".equals(openKind)
                        ? Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP)
                        : new String(bytes.toByteArray(), StandardCharsets.UTF_8);
                js(safe("window.__file && window.__file(" + JSONObject.quote(fileName(uri)) + "," + JSONObject.quote(content) + ")"));
            } catch (IOException e) {
                message("Could not read that file");
            }
        }
    }

    private void installUpdate(File file) {
        if (!file.isFile()) return;
        main.post(() -> {
            if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                try {
                    startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
                } catch (android.content.ActivityNotFoundException ignored) { /* ask again next time */ }
                message("Allow installing updates, then try again.");
                return;
            }
            Intent intent = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(UpdateProvider.uriFor(file), "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                startActivity(intent);
            } catch (android.content.ActivityNotFoundException e) {
                message("This phone has no package installer.");
            }
        });
    }

    private String fileName(Uri uri) {
        try (Cursor cursor = getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && cursor.getString(0) != null) return cursor.getString(0);
        }
        return "file";
    }
}
