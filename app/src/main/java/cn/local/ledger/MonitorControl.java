package cn.local.ledger;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

final class MonitorControl {
    static final String CHANNEL = "offline_monitor";
    static final int NOTIFICATION = 701;
    static final String STOP = "cn.local.ledger.STOP";
    static final Set<String> SUPPORTED = new HashSet<>(Arrays.asList("com.tencent.mm", "com.eg.android.AlipayGphone", "com.unionpay"));
    private static SharedPreferences prefs(Context context) { return context.getSharedPreferences("monitor_flags", Context.MODE_PRIVATE); }
    // 诊断用：只记录计数与时间戳，不记录页面文字内容。
    static void note(Context context, String key, long value) { prefs(context).edit().putLong(key, value).apply(); }
    static void note(Context context, String key, String value) { prefs(context).edit().putString(key, value).apply(); }
    static void bump(Context context, String key) { prefs(context).edit().putInt(key, prefs(context).getInt(key, 0) + 1).apply(); }
    static boolean enabled(Context context) { return prefs(context).getBoolean("enabled", false); }
    static boolean autoResume(Context context) { return prefs(context).getBoolean("autoResume", false); }
    static boolean setAutoResume(Context context, boolean value) { return prefs(context).edit().putBoolean("autoResume", value).commit(); }
    static boolean batteryExempt(Context context) { return context.getSystemService(android.os.PowerManager.class).isIgnoringBatteryOptimizations(context.getPackageName()); }
    static Set<String> packages(Context context) { return new HashSet<>(prefs(context).getStringSet("packages", new HashSet<>())); }
    static boolean notificationAllowed(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (!manager.areNotificationsEnabled()) return false;
        return Build.VERSION.SDK_INT < 33 || context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }
    static String configure(Context context, boolean enabled, String jsonPackages) {
        try {
            JSONArray array = new JSONArray(jsonPackages); Set<String> selected = new HashSet<>();
            for (int i = 0; i < array.length(); i++) { String item = array.getString(i); if (!SUPPORTED.contains(item)) return EncryptedStore.failure("只支持界面中列出的授权应用"); selected.add(item); }
            if (enabled && selected.isEmpty()) return EncryptedStore.failure("请先勾选至少一个允许监测的应用");
            if (enabled && ScreenTextService.instance == null) return EncryptedStore.failure("请先在系统设置授权行账无障碍服务，再返回开启监测");
            if (enabled && !notificationAllowed(context)) return EncryptedStore.failure("请允许通知后再开始；本工具不进行无提示监测");
            SharedPreferences.Editor edit = prefs(context).edit().putBoolean("enabled", enabled);
            if (enabled) edit.putStringSet("packages", selected);
            if (!edit.commit()) return EncryptedStore.failure("无法保存监测设置，未确认启用");
            if (enabled) status(context, "已开启，仅处理授权付款页面");
            else stop(context, "用户已停止监测");
            if (ScreenTextService.instance != null) ScreenTextService.instance.refreshConfiguration();
            if (enabled && !enabled(context)) return EncryptedStore.failure("监测通知频道不可用，未开启监测");
            return new JSONObject().put("ok", true).toString();
        } catch (Exception error) { return EncryptedStore.failure("监测配置无效"); }
    }
    static void stop(Context context, String reason) {
        prefs(context).edit().putBoolean("enabled", false).putString("lastStatus", reason).commit();
        context.getSystemService(NotificationManager.class).cancel(NOTIFICATION);
    }
    static void status(Context context, String status) {
        prefs(context).edit().putString("lastStatus", status).putLong("statusAt", System.currentTimeMillis()).apply();
        if (enabled(context)) notifyStatus(context, status);
    }
    static String snapshot(Context context) {
        try { return new JSONObject().put("enabled", enabled(context)).put("connected", ScreenTextService.instance != null).put("packages", new JSONArray(packages(context))).put("lastStatus", prefs(context).getString("lastStatus", "尚未开始监测")).toString(); }
        catch (Exception ignored) { return "{}"; }
    }
    private static void notifyStatus(Context context, String message) {
        if (!notificationAllowed(context)) { stop(context, "通知被关闭，监测已停止"); return; }
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(CHANNEL, "行账透明监测状态", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("仅在用户授权后进行本机付款文字识别"); manager.createNotificationChannel(channel);
        if (manager.getNotificationChannel(CHANNEL).getImportance() == NotificationManager.IMPORTANCE_NONE) { stop(context, "监测通知频道被关闭，监测已停止"); return; }
        Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pending = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Intent stop = new Intent(context, ScreenTextService.class).setAction(STOP);
        PendingIntent stopPending = PendingIntent.getService(context, 1, stop, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new Notification.Builder(context, CHANNEL).setSmallIcon(android.R.drawable.ic_menu_view).setContentTitle("行账 · 离线文字监测中").setContentText(message).setContentIntent(pending).setOngoing(true).setOnlyAlertOnce(true).setVisibility(Notification.VISIBILITY_SECRET).addAction(new Notification.Action.Builder(android.R.drawable.ic_media_pause, "停止监测", stopPending).build()).build();
        manager.notify(NOTIFICATION, notification);
    }
}
