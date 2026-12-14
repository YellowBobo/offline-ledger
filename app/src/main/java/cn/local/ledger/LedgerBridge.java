package cn.local.ledger;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

final class LedgerBridge {
    private final Context context;
    private final EncryptedStore store;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ScreenTextService service;
    LedgerBridge(Context context, ScreenTextService service) { this.context = context; this.store = new EncryptedStore(context); this.service = service; }
    @JavascriptInterface public String load() { return store.load(); }
    @JavascriptInterface public String save(String json, int expectedRevision) { return store.save(json, expectedRevision); }
    @JavascriptInterface public String fingerprint(String text) { return store.fingerprint(text); }
    @JavascriptInterface public String monitorStatus() { return MonitorControl.snapshot(context); }
    @JavascriptInterface public boolean monitorEnabled() { return MonitorControl.enabled(context); }
    @JavascriptInterface public boolean autoResumeEnabled() { return MonitorControl.autoResume(context); }
    @JavascriptInterface public boolean setAutoResume(boolean enabled) { return MonitorControl.setAutoResume(context, enabled); }
    @JavascriptInterface public boolean batteryExempt() { return MonitorControl.batteryExempt(context); }
    @JavascriptInterface public void requestBatteryExemption() {
        if (context instanceof MainActivity) main.post(((MainActivity) context)::requestBatteryExemption);
    }
    @JavascriptInterface public void openAppSettings() {
        if (context instanceof MainActivity) main.post(((MainActivity) context)::openAppSettings);
    }
    @JavascriptInterface public void requestBillListScan() {
        ScreenTextService target = service != null ? service : ScreenTextService.instance;
        if (target != null) main.post(target::captureForegroundText);
    }
    @JavascriptInterface public String takeBillListText() {
        ScreenTextService target = service != null ? service : ScreenTextService.instance;
        return target != null ? target.takeBillListText() : "";
    }
    @JavascriptInterface public String setMonitoring(boolean enabled, String packages) {
        if (enabled && context instanceof MainActivity && !MonitorControl.notificationAllowed(context)) main.post(() -> ((MainActivity) context).requestNotificationPermission());
        return MonitorControl.configure(context, enabled, packages);
    }
    @JavascriptInterface public void openAccessibility() {
        if (!(context instanceof Activity)) return;
        main.post(() -> context.startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)));
    }
    @JavascriptInterface public void workerReady() { if (service != null) main.post(service::processorReady); }
    @JavascriptInterface public void offerClassification(String txId) {
        if (txId == null || txId.isEmpty()) return;
        MonitorControl.note(context, "pendingPromptTx", txId);
        MainActivity.notifyLedgerChanged();
    }
    @JavascriptInterface public void processorStatus(String message, boolean changed) {
        if (service == null) return;
        main.post(() -> { MonitorControl.status(context, message); if (changed) MainActivity.notifyLedgerChanged(); });
    }
}
