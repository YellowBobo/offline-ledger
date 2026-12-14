package cn.local.ledger;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.WebView;
import android.view.WindowManager;
import java.lang.ref.WeakReference;

public final class MainActivity extends Activity {
    private static WeakReference<MainActivity> current = new WeakReference<>(null);
    private WebView view;
    @Override public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        current = new WeakReference<>(this);
        view = LocalWebView.create(this, new LedgerBridge(this, null));
        setContentView(view);
        view.loadUrl("file:///android_asset/index.html");
    }
    void requestBatteryExemption() {
        PowerManager manager = getSystemService(PowerManager.class);
        if (manager != null && manager.isIgnoringBatteryOptimizations(getPackageName())) return;
        try { startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + getPackageName()))); }
        catch (Exception ignored) { startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)); }
    }
    void openAppSettings() {
        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
    }
    void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 301);
        else startActivity(new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName()));
    }
    @Override protected void onResume() {
        super.onResume();
        if (ScreenTextService.instance != null) ScreenTextService.instance.hideFloat();
        notifyLedgerChanged();
        if (ScreenTextService.instance != null) ScreenTextService.instance.wakeProcessor();
        // 后台识别/写入可能晚于回到前台，补两次刷新，避免看到旧账本。
        if (view != null) { view.postDelayed(MainActivity::notifyLedgerChanged, 350); view.postDelayed(MainActivity::notifyLedgerChanged, 1200); view.postDelayed(this::showPendingPrompt, 1600); }
    }
    @Override protected void onStop() {
        super.onStop();
        if (ScreenTextService.instance != null) ScreenTextService.instance.showFloat();
    }
    private void showPendingPrompt() {
        if (view == null) return;
        String pending = getSharedPreferences("monitor_flags", MODE_PRIVATE).getString("pendingPromptTx", null);
        if (pending == null || pending.isEmpty()) return;
        getSharedPreferences("monitor_flags", MODE_PRIVATE).edit().remove("pendingPromptTx").apply();
        view.evaluateJavascript("window.offerClassification && window.offerClassification('" + pending.replace("'", "") + "')", null);
    }
    static void notifyLedgerChanged() {
        MainActivity activity = current.get();
        if (activity != null && activity.view != null) activity.runOnUiThread(() -> { if (activity.view != null) activity.view.evaluateJavascript("window.onLedgerChanged && window.onLedgerChanged()", null); });
    }
    @Override protected void onDestroy() {
        if (current.get() == this) current.clear();
        if (view != null) { view.removeJavascriptInterface("AndroidStore"); view.destroy(); view = null; }
        super.onDestroy();
    }
}
