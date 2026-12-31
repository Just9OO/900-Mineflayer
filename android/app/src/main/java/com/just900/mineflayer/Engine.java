package com.just900.mineflayer;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * The bot engine: a Node.js process running the same code as the desktop app. It talks over stdin/stdout,
 * one JSON message per line, so no network port is opened on the phone.
 */
final class Engine {
    static final String TAG = "M900";

    interface Listener {
        /** A raw JSON line from the engine, delivered on a background thread. */
        void onMessage(String json, JSONObject parsed);
    }

    private static Engine instance;

    static synchronized Engine get(Context context) {
        if (instance == null) instance = new Engine(context.getApplicationContext());
        return instance;
    }

    private final Context context;
    private final Handler main = new Handler(Looper.getMainLooper());
    // start-up and every write happen on this thread, in order
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final List<Listener> listeners = new ArrayList<>();
    private final List<Long> restarts = new ArrayList<>();
    private volatile Process process;
    private OutputStream input;
    private boolean quitting;

    private Engine(Context context) {
        this.context = context;
    }

    synchronized void addListener(Listener l) {
        if (!listeners.contains(l)) listeners.add(l);
    }

    synchronized void removeListener(Listener l) {
        listeners.remove(l);
    }

    void start() {
        io.execute(this::startNow);
    }

    private void startNow() {
        if (process != null) return;
        quitting = false;
        try {
            File runtime = unpack();
            File data = new File(context.getFilesDir(), "data");
            if (!data.isDirectory() && !data.mkdirs()) throw new IOException("cannot create " + data);
            String nativeDir = context.getApplicationInfo().nativeLibraryDir;
            ProcessBuilder builder = new ProcessBuilder(
                    nativeDir + "/libnode.so", "--max-old-space-size=512",
                    new File(runtime, "engine/src/bridge/server.js").getAbsolutePath());
            builder.directory(data);
            builder.environment().put("LD_LIBRARY_PATH", new File(runtime, "lib").getAbsolutePath() + ":" + nativeDir);
            builder.environment().put("HOME", data.getAbsolutePath());
            builder.environment().put("TMPDIR", context.getCacheDir().getAbsolutePath());
            builder.environment().put("OPENSSL_CONF", "/dev/null");
            // this Node build has no system trust store to fall back on inside our app's sandbox (Termux
            // has its own, at a path that doesn't exist here), so every HTTPS call - sign-in, settings
            // sync, update checks - would otherwise fail with "unable to get local issuer certificate".
            // Both variables point at the same bundle (see ca_bundle() in prepare-android.py): whichever
            // one Node's TLS code actually consults, this covers it.
            String cacert = new File(runtime, "cacert.pem").getAbsolutePath();
            builder.environment().put("SSL_CERT_FILE", cacert);
            builder.environment().put("NODE_EXTRA_CA_CERTS", cacert);
            builder.environment().put("MCBOT_APP", "1");
            builder.environment().put("MCBOT_DATA", data.getAbsolutePath());
            builder.environment().put("MCBOT_DNS", String.join(",", dnsServers()));
            builder.environment().put("MCBOT_PLATFORM", "android");
            Process started = builder.start();
            process = started;
            input = started.getOutputStream();
            read(started);
            drain(started);
        } catch (Exception e) {
            Log.e(TAG, "engine failed to start", e);
            publish(event("notify", "body", "The bot engine could not start: " + e.getMessage()));
        }
    }

    private void read(final Process p) {
        new Thread(() -> {
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) publish(line);
            } catch (IOException e) {
                Log.w(TAG, "engine output closed: " + e.getMessage());
            }
            exited(p);
        }, "engine-out").start();
    }

    private void drain(final Process p) {
        new Thread(() -> {
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(p.getErrorStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) Log.w(TAG, "node: " + line);
            } catch (IOException ignored) {
                // the process is gone; exited() handles it
            }
        }, "engine-err").start();
    }

    private void exited(Process p) {
        io.execute(() -> {
            if (process != p) return;
            process = null;
            input = null;
            if (quitting) return;
            Log.e(TAG, "engine stopped unexpectedly");
            publish(event("down", null, null));
            long now = System.currentTimeMillis();
            restarts.removeIf(t -> now - t > 60000);
            if (restarts.size() >= 3) return;
            restarts.add(now);
            main.postDelayed(this::start, 1500);
        });
    }

    private static String event(String name, String key, String value) {
        try {
            JSONObject o = new JSONObject().put("ev", name);
            if (key != null) o.put(key, value);
            return o.toString();
        } catch (JSONException e) {
            return "{}";
        }
    }

    private void publish(String line) {
        JSONObject parsed;
        try {
            parsed = new JSONObject(line);
        } catch (JSONException e) {
            Log.w(TAG, "ignored output from the engine");
            return;
        }
        List<Listener> copy;
        synchronized (this) {
            copy = new ArrayList<>(listeners);
        }
        for (Listener l : copy) l.onMessage(line, parsed);
    }

    void send(final String json) {
        io.execute(() -> {
            if (input == null) return;
            try {
                input.write((json.replace('\n', ' ') + "\n").getBytes(StandardCharsets.UTF_8));
                input.flush();
            } catch (IOException e) {
                Log.w(TAG, "could not reach the engine: " + e.getMessage());
            }
        });
    }

    void call(String method, JSONObject params) {
        try {
            JSONObject o = new JSONObject().put("method", method);
            if (params != null) o.put("params", params);
            send(o.toString());
        } catch (JSONException e) {
            Log.w(TAG, "bad message", e);
        }
    }

    void quit() {
        io.execute(() -> quitting = true);
        call("shutdown", null);
        final Process p = process;
        if (p != null) main.postDelayed(p::destroy, 1500);
    }

    /** The system's DNS servers: Node needs them for SRV records because Android has no resolv.conf. */
    List<String> dnsServers() {
        List<String> out = new ArrayList<>();
        ConnectivityManager manager = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
        Network network = manager == null ? null : manager.getActiveNetwork();
        LinkProperties link = network == null ? null : manager.getLinkProperties(network);
        if (link != null) {
            for (InetAddress address : link.getDnsServers()) {
                String host = address.getHostAddress();
                if (host != null && !host.contains("%")) out.add(host);
            }
        }
        return out;
    }

    void networkChanged() {
        try {
            call("network", new JSONObject().put("dns", new JSONArray(dnsServers())));
        } catch (JSONException e) {
            Log.w(TAG, "bad message", e);
        }
    }

    // Copies the engine code and Node's shared libraries out of the APK, once per installed version.
    private File unpack() throws Exception {
        PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
        File root = new File(context.getFilesDir(), "runtime");
        File target = new File(root, String.valueOf(info.lastUpdateTime));
        File done = new File(target, ".complete");
        if (done.isFile()) return target;
        delete(root);
        unzip("engine.zip", new File(target, "engine"));
        String dir = new File(context.getApplicationInfo().nativeLibraryDir).getName();
        String abi = dir.equals("arm64") ? "arm64-v8a" : dir.equals("arm") ? "armeabi-v7a" : dir;
        unzip("rt-" + abi + ".zip", new File(target, "lib"));
        copyAsset("cacert.pem", new File(target, "cacert.pem"));
        if (!done.createNewFile()) throw new IOException("cannot finish unpacking");
        return target;
    }

    // a plain (non-zipped) asset, as opposed to unzip() below
    private void copyAsset(String asset, File to) throws IOException {
        try (InputStream in = context.getAssets().open(asset); OutputStream out = new FileOutputStream(to)) {
            byte[] buffer = new byte[65536];
            int n;
            while ((n = in.read(buffer)) > 0) out.write(buffer, 0, n);
        }
    }

    private void unzip(String asset, File to) throws IOException {
        String base = to.getCanonicalPath() + File.separator;
        byte[] buffer = new byte[65536];
        try (InputStream raw = context.getAssets().open(asset); ZipInputStream zip = new ZipInputStream(raw)) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                File file = new File(to, entry.getName());
                if (!file.getCanonicalPath().startsWith(base)) throw new IOException("unsafe path in " + asset);
                if (entry.isDirectory()) continue;
                File parent = file.getParentFile();
                if (parent != null && !parent.isDirectory() && !parent.mkdirs()) throw new IOException("cannot create " + parent);
                try (OutputStream out = new FileOutputStream(file)) {
                    int n;
                    while ((n = zip.read(buffer)) > 0) out.write(buffer, 0, n);
                }
            }
        }
    }

    private static void delete(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) delete(child);
        if (file.exists() && !file.delete()) Log.w(TAG, "could not delete " + file.getName());
    }
}
