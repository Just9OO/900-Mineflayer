package com.just900.mineflayer;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;

import org.json.JSONObject;

/**
 * Foreground service that keeps the engine alive while the app is in the background, shows the connection
 * state, holds the CPU and Wi-Fi awake while connected, and tells the engine about network changes.
 */
public class EngineService extends Service implements Engine.Listener {
    static final String ACTION_STOP = "com.just900.mineflayer.STOP";
    static final String ACTION_QUIT = "com.just900.mineflayer.QUIT";
    static final String PREFS = "app";
    private static final String CHANNEL_STATUS = "status";
    private static final String CHANNEL_ALERTS = "alerts";
    private static final int ID_STATUS = 1;
    private static final int ID_ALERT = 2;

    private final Handler main = new Handler(Looper.getMainLooper());
    private Engine engine;
    private SharedPreferences prefs;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private ConnectivityManager.NetworkCallback network;
    private String text = "Not connected";
    private boolean wants;
    private boolean resume;

    static void start(Context context) {
        Intent intent = new Intent(context, EngineService.class);
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent);
        else context.startService(intent);
    }

    static boolean foreground; // set by the activity: no alert notifications while it is on screen

    @Override
    public void onCreate() {
        super.onCreate();
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        engine = Engine.get(this);
        engine.addListener(this);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            manager.createNotificationChannel(new NotificationChannel(CHANNEL_STATUS, "Connection status", NotificationManager.IMPORTANCE_LOW));
            manager.createNotificationChannel(new NotificationChannel(CHANNEL_ALERTS, "Alerts", NotificationManager.IMPORTANCE_DEFAULT));
        }
        PowerManager power = (PowerManager) getSystemService(POWER_SERVICE);
        wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "m900:connection");
        wakeLock.setReferenceCounted(false);
        WifiManager wifi = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
        if (wifi != null) {
            wifiLock = wifi.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "m900:connection");
            wifiLock.setReferenceCounted(false);
        }
        watchNetwork();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        show();
        String action = intent == null ? null : intent.getAction();
        if (ACTION_QUIT.equals(action)) {
            prefs.edit().putBoolean("wantsConnection", false).apply();
            engine.quit();
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }
        // the system restarted us after killing the app: reconnect if we were connected
        if (intent == null && prefs.getBoolean("wantsConnection", false)) resume = true;
        engine.start();
        if (ACTION_STOP.equals(action)) engine.call("stop", null);
        return START_STICKY;
    }

    private Notification.Builder builder(String channel) {
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, channel) : new Notification.Builder(this);
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return b.setSmallIcon(R.drawable.ic_status)
                .setContentIntent(PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    }

    private PendingIntent service(String action, int code) {
        return PendingIntent.getService(this, code, new Intent(this, EngineService.class).setAction(action),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    @SuppressWarnings("deprecation")
    private Notification status() {
        Notification.Builder b = builder(CHANNEL_STATUS).setContentTitle("900 Mineflayer").setContentText(text).setOngoing(true).setOnlyAlertOnce(true);
        if (wants) b.addAction(new Notification.Action.Builder(R.drawable.ic_status, "Disconnect", service(ACTION_STOP, 1)).build());
        b.addAction(new Notification.Action.Builder(R.drawable.ic_status, "Quit", service(ACTION_QUIT, 2)).build());
        return b.build();
    }

    private void show() {
        if (Build.VERSION.SDK_INT >= 34) startForeground(ID_STATUS, status(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(ID_STATUS, status());
    }

    void updateLocks() {
        boolean hold = wants && prefs.getBoolean("wakeLock", true);
        if (hold) {
            if (!wakeLock.isHeld()) wakeLock.acquire();
            if (wifiLock != null && !wifiLock.isHeld()) wifiLock.acquire();
        } else {
            if (wakeLock.isHeld()) wakeLock.release();
            if (wifiLock != null && wifiLock.isHeld()) wifiLock.release();
        }
    }

    @Override
    public void onMessage(String json, JSONObject msg) {
        main.post(() -> handle(msg));
    }

    private void handle(JSONObject msg) {
        String ev = msg.optString("ev");
        if (ev.equals("ready")) {
            Log.i(Engine.TAG, "engine ready");
            if (resume) engine.call("restart", null);
            resume = false;
        } else if (ev.equals("status")) {
            wants = msg.optBoolean("wantsConnection");
            String state = msg.optString("state");
            String host = msg.optString("host");
            String count = msg.optString("count");
            Log.i(Engine.TAG, "status " + state);
            prefs.edit().putBoolean("wantsConnection", wants).apply();
            String label = state.equals("online") ? "Online" : state.equals("joining") ? "Connecting" : state.equals("reconnecting") ? "Reconnecting" : "Offline";
            text = state.equals("offline") && !wants ? "Not connected" : label + (host.isEmpty() ? "" : " · " + host) + (count.isEmpty() ? "" : " · " + count);
            updateLocks();
            getSystemService(NotificationManager.class).notify(ID_STATUS, status());
            if (msg.optBoolean("dropped")) alert("Lost connection to " + host);
        } else if (ev.equals("notify")) {
            alert(msg.optString("body"));
        } else if (ev.equals("down")) {
            wants = false;
            updateLocks();
        }
    }

    private void alert(String body) {
        if (foreground || !prefs.getBoolean("notifications", true)) return;
        Notification n = builder(CHANNEL_ALERTS).setContentTitle("900 Mineflayer").setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body)).setAutoCancel(true).build();
        getSystemService(NotificationManager.class).notify(ID_ALERT, n);
    }

    private void watchNetwork() {
        ConnectivityManager manager = (ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
        network = new ConnectivityManager.NetworkCallback() {
            @Override
            public void onAvailable(Network n) {
                main.postDelayed(engine::networkChanged, 1500);
            }
        };
        NetworkRequest request = new NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build();
        manager.registerNetworkCallback(request, network);
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        // swiping the app away keeps a live connection, but there is no reason to idle in the background
        if (!wants) {
            engine.quit();
            stopSelf();
        }
    }

    @Override
    public void onDestroy() {
        engine.removeListener(this);
        ((ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE)).unregisterNetworkCallback(network);
        wants = false;
        updateLocks();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
