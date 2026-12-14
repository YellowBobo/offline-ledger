package cn.local.ledger;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.KeyguardManager;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.hardware.HardwareBuffer;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.Display;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.webkit.WebView;
import android.widget.TextView;
import org.json.JSONObject;
import java.util.ArrayDeque;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class ScreenTextService extends AccessibilityService {
    private static final String TAG = "OfflineLedger";
    static volatile ScreenTextService instance;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ArrayDeque<JSONObject> queue = new ArrayDeque<>();
    private WebView processor;
    private boolean ready;
    private long lastScanAt;
    private int lastSignature;
    private boolean hasSignature;
    private String pendingPackage;
    private boolean scanScheduled;
    private final Runnable delayedScan = () -> {
        scanScheduled = false;
        String name = pendingPackage; pendingPackage = null;
        if (name != null) scanPage(name);
    };
    private final ExecutorService ocrExecutor = Executors.newSingleThreadExecutor();
    private long lastOcrAt;
    private boolean ocrInFlight;
    @Override protected void onServiceConnected() {
        super.onServiceConnected(); instance = this;
        Log.i(TAG, "service connected");
        MonitorControl.note(this, "serviceConnectedAt", System.currentTimeMillis());
        if (MonitorControl.autoResume(this) && MonitorControl.enabled(this)) MonitorControl.status(this, "系统服务已重连，监测继续（已开启自动恢复）");
        else MonitorControl.stop(this, "系统服务已连接，请在行账中明确开启监测");
        processor = LocalWebView.create(this, new LedgerBridge(this, this));
        processor.loadUrl("file:///android_asset/worker.html");
        refreshConfiguration(); MainActivity.notifyLedgerChanged();
    }
    void refreshConfiguration() {
        main.post(() -> {
            AccessibilityServiceInfo info = getServiceInfo(); if (info == null) return;
            Set<String> packages = MonitorControl.packages(this);
            info.eventTypes = AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED | AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED;
            info.feedbackType = AccessibilityServiceInfo.FEEDBACK_GENERIC; info.notificationTimeout = 600;
            info.packageNames = MonitorControl.enabled(this) ? packages.toArray(new String[0]) : new String[] { getPackageName() };
            setServiceInfo(info);
            if (!MonitorControl.enabled(this)) { queue.clear(); hasSignature = false; pendingPackage = null; scanScheduled = false; main.removeCallbacks(delayedScan); }
        });
    }
    @Override public void onAccessibilityEvent(AccessibilityEvent event) {
        if (!MonitorControl.enabled(this)) return;
        if (!MonitorControl.notificationAllowed(this)) { MonitorControl.stop(this, "通知权限关闭，已停止监测"); refreshConfiguration(); return; }
        if (getSystemService(KeyguardManager.class).isKeyguardLocked()) { queue.clear(); hasSignature = false; MonitorControl.status(this, "手机已锁定，暂不读取页面"); return; }
        CharSequence packageName = event.getPackageName();
        if (packageName == null || !MonitorControl.packages(this).contains(packageName.toString())) return;
        MonitorControl.bump(this, "eventCount");
        MonitorControl.note(this, "lastEventAt", System.currentTimeMillis());
        MonitorControl.note(this, "lastEventPkg", packageName.toString());
        if (event.getEventType() == AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED) hasSignature = false;
        long elapsed = SystemClock.elapsedRealtime();
        if (elapsed - lastScanAt < 900) {
            pendingPackage = packageName.toString();
            if (!scanScheduled) { scanScheduled = true; main.postDelayed(delayedScan, 900 - (elapsed - lastScanAt)); }
            return;
        }
        scanPage(packageName.toString());
    }
    private void scanPage(String packageName) {
        if (!MonitorControl.enabled(this) || !MonitorControl.packages(this).contains(packageName)) return;
        if (getSystemService(KeyguardManager.class).isKeyguardLocked()) { queue.clear(); hasSignature = false; MonitorControl.status(this, "手机已锁定，暂不读取页面"); return; }
        lastScanAt = SystemClock.elapsedRealtime();
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) { MonitorControl.status(this, "页面无法读取，可能漏记；可手动补记"); return; }
        try {
            if (root.getPackageName() == null || !packageName.toString().contentEquals(root.getPackageName())) return;
            StringBuilder text = new StringBuilder(); int[] remaining = { 180 }; collect(root, text, remaining);
            if (text.length() == 0) { MonitorControl.status(this, "页面无可访问文字，本版无截图 OCR"); return; }
            int signature = 31 * packageName.hashCode() + text.toString().hashCode();
            if (hasSignature && lastSignature == signature) return;
            hasSignature = true; lastSignature = signature;
            String value = text.toString();
            if (packageName.toString().equals("com.eg.android.AlipayGphone")) lastAlipayText = value;
            MonitorControl.bump(this, "captureCount");
            MonitorControl.note(this, "lastCaptureAt", System.currentTimeMillis());
            MonitorControl.note(this, "lastCapturePkg", packageName);
            MonitorControl.note(this, "lastCaptureLen", (long) value.length());
            Log.i(TAG, "capture pkg=" + packageName + " len=" + value.length());
            if (value.contains("支付密码") || value.contains("验证码") || value.contains("输入密码") || value.contains("付款码") || value.contains("收款码")) { MonitorControl.note(this, "lastSkip", "sensitive"); MonitorControl.status(this, "敏感页面已跳过，不保存原文"); return; }
            enqueueObservation(packageName, value);
            if (value.length() < 40) maybeOcr(packageName);
        } catch (Exception ignored) { MonitorControl.status(this, "页面读取失败，请手动检查是否漏记"); }
        finally { root.recycle(); }
    }

    private void enqueueObservation(String packageName, String value) throws Exception {
        JSONObject observation = new JSONObject().put("text", value).put("source", packageName.toString()).put("observedAt", System.currentTimeMillis());
        if (queue.size() >= 12) { queue.clear(); MonitorControl.note(this, "lastSkip", "overflow"); MonitorControl.status(this, "识别处理积压，可能漏记；请手动检查"); }
        queue.add(observation); drain();
        Log.i(TAG, "queued, ready=" + ready + " queue=" + queue.size());
    }

    /** 无障碍文字过少时，用无障碍截图 + 本机 OCR 兜底；图片只在内存中，不落盘。 */
    private void maybeOcr(String packageName) {
        if (Build.VERSION.SDK_INT < 30 || ocrInFlight || !MonitorControl.enabled(this)) return;
        long now = SystemClock.elapsedRealtime();
        if (now - lastOcrAt < 2500) return;
        lastOcrAt = now; ocrInFlight = true;
        MonitorControl.bump(this, "ocrCount");
        try {
            takeScreenshot(Display.DEFAULT_DISPLAY, ocrExecutor, new TakeScreenshotCallback() {
                @Override public void onSuccess(ScreenshotResult result) {
                    String text = ""; String status = "empty";
                    HardwareBuffer buffer = result.getHardwareBuffer();
                    Bitmap software = null;
                    String stage = "wrap";
                    try {
                        Bitmap wrapped = Bitmap.wrapHardwareBuffer(buffer, result.getColorSpace());
                        if (wrapped != null) {
                            // 硬件位图不能画到软件 Canvas，先尝试 copy，再退回内存 PNG 编解码
                            software = toSoftware(wrapped);
                            wrapped.recycle();
                        }
                        if (software != null) {
                            int width = software.getWidth(), height = software.getHeight();
                            MonitorControl.note(ScreenTextService.this, "lastOcrSize", (long) (width * 10000 + height));
                            stage = "scale";
                            if (width > 900) {
                                Bitmap scaled = Bitmap.createScaledBitmap(software, 900, Math.max(1, height * 900 / width), true);
                                software.recycle(); software = scaled;
                            }
                            stage = "luma";
                            long luma = 0; int samples = 0;
                            for (int y = 0; y < software.getHeight(); y += 24) for (int x = 0; x < software.getWidth(); x += 24) {
                                int c = software.getPixel(x, y);
                                luma += ((c >> 16 & 255) * 299 + (c >> 8 & 255) * 587 + (c & 255) * 114) / 1000; samples++;
                            }
                            MonitorControl.note(ScreenTextService.this, "lastOcrLuma", samples == 0 ? -1 : luma / samples);
                            stage = "ocr";
                            text = ScreenOcr.recognize(ScreenTextService.this, software);
                            status = text.isEmpty() ? "empty" : "ok";
                        } else status = "no-bitmap";
                    } catch (Throwable error) {
                        status = "error:" + stage + ":" + error.getClass().getSimpleName() + ":" + error.getMessage();
                    } finally {
                        if (software != null) software.recycle();
                        try { buffer.close(); } catch (Throwable ignored) { }
                    }
                    final String finalText = text, finalStatus = status;
                    main.post(() -> finishOcr(packageName, finalText, finalStatus));
                }
                @Override public void onFailure(int errorCode) {
                    main.post(() -> finishOcr(packageName, "", "fail:" + errorCode));
                }
            });
        } catch (Throwable error) {
            ocrInFlight = false;
            MonitorControl.note(this, "lastOcrStatus", "throw:" + error.getClass().getSimpleName());
        }
    }

    private void finishOcr(String packageName, String text, String status) {
        ocrInFlight = false;
        MonitorControl.note(this, "lastOcrStatus", status);
        MonitorControl.note(this, "lastOcrLen", (long) text.length());
        if (!MonitorControl.enabled(this) || text.isEmpty()) return;
        try { enqueueObservation(packageName, text); } catch (Exception ignored) { }
    }
    @SuppressWarnings("deprecation")
    private void collect(AccessibilityNodeInfo node, StringBuilder result, int[] remaining) {
        if (remaining[0]-- <= 0 || result.length() >= 12000 || node.isPassword()) return;
        CharSequence text = node.getText(), description = node.getContentDescription();
        if (text != null && text.length() > 0) result.append(text).append('\n');
        if (description != null && description.length() > 0 && (text == null || !description.toString().contentEquals(text))) result.append(description).append('\n');
        for (int i = 0; i < node.getChildCount() && remaining[0] > 0 && result.length() < 12000; i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null) { try { collect(child, result, remaining); } finally { child.recycle(); } }
        }
    }
    void processorReady() { ready = true; MonitorControl.note(this, "workerReadyAt", System.currentTimeMillis()); Log.i(TAG, "worker ready"); drain(); dispatchBillList(); }
    /** 前台回到行账时强制重载后台 worker，避免 WebView 渲染进程被系统挂起后 evaluateJavascript 静默失效。 */
    void wakeProcessor() {
        if (processor == null) return;
        ready = false;
        processor.loadUrl("file:///android_asset/worker.html");
    }
    private String billListText = "";
    // 服务可能被系统重连，缓存放在静态字段里以便同一进程内跨实例保留
    private static volatile String lastAlipayText = "";
    /** 按需扫描当前前台窗口文本（仅支付宝），供“扫描账单列表”一次性使用，不保存原文。 */
    void captureForegroundText() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) { billListText = lastAlipayText; return; }
        try {
            CharSequence pkg = root.getPackageName();
            // 行账在前台时取不到支付宝窗口，回退到最近一次支付宝页面文本
            if (pkg == null || !pkg.toString().equals("com.eg.android.AlipayGphone")) { billListText = lastAlipayText; return; }
            StringBuilder text = new StringBuilder(); int[] remaining = { 400 };
            collect(root, text, remaining);
            billListText = text.toString();
            MonitorControl.note(this, "lastListScanLen", (long) billListText.length());
        } catch (Exception ignored) { billListText = ""; }
        finally { root.recycle(); }
    }
    String takeBillListText() { String value = billListText; billListText = ""; return value; }
    private static volatile String pendingBillList = null;
    private View floatButton;
    private WindowManager floatWindow;
    private final Handler uiHandler = new Handler(Looper.getMainLooper());
    private WindowManager.LayoutParams floatParams;
    private int floatSize;

    /** 应用退到后台时显示侧边悬浮按钮，点击扫描当前支付宝页面文本。 */
    void showFloat() {
        if (floatButton != null || !MonitorControl.enabled(this)) return;
        try {
            WindowManager manager = (WindowManager) getSystemService(WINDOW_SERVICE);
            TextView button = new TextView(this);
            button.setText("扫");
            button.setTextColor(Color.WHITE);
            button.setTextSize(14);
            button.setGravity(Gravity.CENTER);
            GradientDrawable background = new GradientDrawable();
            background.setColor(0xCC16715E);
            background.setCornerRadius(999f);
            button.setBackground(background);
            floatSize = dp(48);
            WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                floatSize, floatSize,
                WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                    | WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL
                    | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
            params.gravity = Gravity.TOP | Gravity.END;
            params.y = Math.round(getResources().getDisplayMetrics().heightPixels * 0.45f);
            params.x = dp(12);
            floatParams = params;
            button.addOnLayoutChangeListener((view, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom) -> {
                MonitorControl.note(this, "floatW", (long) (right - left));
                MonitorControl.note(this, "floatH", (long) (bottom - top));
            });
            button.setOnTouchListener(new View.OnTouchListener() {
                float downX, downY; int startX, startY; boolean moved; long downAt;
                @Override public boolean onTouch(View view, MotionEvent event) {
                    switch (event.getActionMasked()) {
                        case MotionEvent.ACTION_DOWN:
                            downX = event.getRawX(); downY = event.getRawY();
                            startX = floatParams.x; startY = floatParams.y;
                            moved = false; downAt = SystemClock.elapsedRealtime();
                            return true;
                        case MotionEvent.ACTION_MOVE: {
                            float dx = event.getRawX() - downX, dy = event.getRawY() - downY;
                            if (Math.abs(dx) > 12 || Math.abs(dy) > 12) moved = true;
                            if (moved) {
                                floatParams.x = Math.round(startX - dx);
                                floatParams.y = Math.round(startY + dy);
                                clampFloat();
                                applyFloatParams();
                            }
                            return true;
                        }
                        case MotionEvent.ACTION_UP:
                            MonitorControl.note(ScreenTextService.this, "floatTouchUp", System.currentTimeMillis());
                            if (!moved && SystemClock.elapsedRealtime() - downAt < 400) {
                                MonitorControl.note(ScreenTextService.this, "floatClick", System.currentTimeMillis());
                                scanListByOcr();
                            } else snapToEdge();
                            return true;
                    }
                    return false;
                }
            });
            manager.addView(button, params);
            floatButton = button; floatWindow = manager;
            MonitorControl.note(this, "floatShownAt", System.currentTimeMillis());
        } catch (Throwable error) { floatButton = null; MonitorControl.note(this, "floatError", error.getClass().getSimpleName()); }
    }
    void hideFloat() {
        if (floatButton == null) return;
        try { if (floatWindow != null) floatWindow.removeView(floatButton); } catch (Throwable ignored) { }
        floatButton = null; floatWindow = null;
    }
    private int dp(float value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    /** 无障碍截图给的是硬件位图，只能 copy 成软件位图（软件 Canvas 不能画硬件位图），全程内存。 */
    private Bitmap toSoftware(Bitmap wrapped) {
        Bitmap copy = wrapped.copy(Bitmap.Config.ARGB_8888, false);
        if (copy == null) throw new IllegalStateException("copy null");
        MonitorControl.note(this, "bitmapSrc", "copy cfg=" + copy.getConfig());
        return copy;
    }
    private void applyFloatParams() {
        try {
            if (floatWindow != null && floatButton != null) {
                floatButton.post(() -> {
                    try { floatWindow.updateViewLayout(floatButton, floatParams); } catch (Throwable ignored) { }
                });
            }
        }
        catch (Throwable ignored) { }
    }
    private void clampFloat() {
        if (floatParams == null) return;
        int screenWidth = getResources().getDisplayMetrics().widthPixels;
        int screenHeight = getResources().getDisplayMetrics().heightPixels;
        floatParams.y = Math.max(dp(24), Math.min(screenHeight - floatSize - dp(24), floatParams.y));
        floatParams.x = Math.max(dp(12), Math.min(screenWidth - floatSize - dp(12), floatParams.x));
    }
    private void snapToEdge() {
        if (floatParams == null) return;
        floatParams.x = dp(12);
        applyFloatParams();
    }
    /** 悬浮按钮点击：截图 + 本机 OCR 解析支付宝账单列表，全程内存处理不落盘。 */
    private void scanListByOcr() {
        if (Build.VERSION.SDK_INT < 30) return;
        MonitorControl.note(this, "listScanAt", System.currentTimeMillis());
        AccessibilityNodeInfo root = getRootInActiveWindow();
        boolean onAlipay = root != null && root.getPackageName() != null
            && root.getPackageName().toString().equals("com.eg.android.AlipayGphone");
        if (root != null) root.recycle();
        if (!onAlipay) { MonitorControl.status(this, "请先把支付宝账单页切到前台再点扫"); return; }
        MonitorControl.bump(this, "listOcrCount");
        takeScreenshot(Display.DEFAULT_DISPLAY, ocrExecutor, new TakeScreenshotCallback() {
            @Override public void onSuccess(ScreenshotResult result) {
                String text = "";
                HardwareBuffer buffer = result.getHardwareBuffer();
                Bitmap software = null;
                String stage = "wrap";
                try {
                    Bitmap wrapped = Bitmap.wrapHardwareBuffer(buffer, result.getColorSpace());
                    if (wrapped != null) {
                        stage = "copy";
                        // 硬件位图不能画到软件 Canvas，先尝试 copy，再退回内存 PNG 编解码
                        software = toSoftware(wrapped);
                        wrapped.recycle();
                        if (software == null) throw new IllegalStateException("copy null");
                        int width = software.getWidth(), height = software.getHeight();
                        stage = "crop";
                        int cut = Math.round(width * 0.16f); // 去掉左侧图标列，避免 OCR 把图标当标题首字
                        if (cut > 0 && cut < width / 3) {
                            Bitmap cropped = Bitmap.createBitmap(width - cut, height, Bitmap.Config.ARGB_8888);
                            new Canvas(cropped).drawBitmap(software, -cut, 0, null);
                            software.recycle(); software = cropped;
                            width = software.getWidth();
                        }
                        stage = "scale";
                        if (width > 900) {
                            Bitmap scaled = Bitmap.createScaledBitmap(software, 900, Math.max(1, height * 900 / width), true);
                            software.recycle(); software = scaled;
                        }
                        stage = "ocr";
                        MonitorControl.note(ScreenTextService.this, "listOcrStage", "ocr-start");
                        text = ScreenOcr.recognize(ScreenTextService.this, software);
                        MonitorControl.note(ScreenTextService.this, "listOcrDoneAt", System.currentTimeMillis());
                        MonitorControl.note(ScreenTextService.this, "listOcrLen", (long) text.length());
                    }
                } catch (Throwable error) {
                    MonitorControl.note(ScreenTextService.this, "listOcrError", System.currentTimeMillis() + " " + stage + ":" + error.getClass().getSimpleName() + ":" + error.getMessage());
                } finally {
                    if (software != null) software.recycle();
                    try { buffer.close(); } catch (Throwable ignored) { }
                }
                final String finalText = text;
                main.post(() -> {
                    pendingBillList = finalText;
                    MonitorControl.note(ScreenTextService.this, "lastListScanLen", (long) finalText.length());
                    if (pendingBillList.isEmpty()) { MonitorControl.status(ScreenTextService.this, "截图识别没有文字，请确认页面清晰"); return; }
                    if (ready) dispatchBillList();
                    else if (processor != null) { ready = false; processor.loadUrl("file:///android_asset/worker.html"); }
                });
            }
            @Override public void onFailure(int errorCode) {
                MonitorControl.status(ScreenTextService.this, "截图失败，无法识别列表（" + errorCode + "）");
            }
        });
    }
    private void dispatchBillList() {
        if (pendingBillList == null || pendingBillList.isEmpty() || processor == null) return;
        String text = pendingBillList; pendingBillList = null;
        try {
            JSONObject payload = new JSONObject().put("text", text).put("source", "com.eg.android.AlipayGphone");
            processor.evaluateJavascript("window.receiveBillList && window.receiveBillList(" + payload + ")", null);
        } catch (Exception ignored) { }
    }
    private void drain() {
        if (!ready || processor == null || !MonitorControl.enabled(this)) { Log.i(TAG, "drain skipped ready=" + ready + " hasProcessor=" + (processor != null) + " enabled=" + MonitorControl.enabled(this)); return; }
        while (!queue.isEmpty()) {
            JSONObject next = queue.removeFirst();
            processor.evaluateJavascript("window.receiveScreenText(" + next.toString() + ")", null);
        }
    }
    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && MonitorControl.STOP.equals(intent.getAction())) { MonitorControl.stop(this, "用户从通知停止监测"); refreshConfiguration(); MainActivity.notifyLedgerChanged(); }
        return START_NOT_STICKY;
    }
    @Override public void onInterrupt() { if (MonitorControl.autoResume(this) && MonitorControl.enabled(this)) MonitorControl.status(this, "系统中断，等待重连（已开启自动恢复）"); else MonitorControl.stop(this, "系统中断监测，可能漏记"); queue.clear(); refreshConfiguration(); MainActivity.notifyLedgerChanged(); }
    @Override public boolean onUnbind(Intent intent) {
        MonitorControl.note(this, "disconnectAt", System.currentTimeMillis());
        Log.i(TAG, "service unbind");
        if (instance == this) instance = null;
        if (MonitorControl.autoResume(this) && MonitorControl.enabled(this)) MonitorControl.status(this, "系统服务断开，等待重连（已开启自动恢复）");
        else MonitorControl.stop(this, "系统服务断开，监测已停止，可能漏记"); queue.clear(); MainActivity.notifyLedgerChanged(); return super.onUnbind(intent);
    }
    @Override public void onDestroy() {
        MonitorControl.note(this, "serviceDestroyedAt", System.currentTimeMillis());
        Log.i(TAG, "service destroyed");
        if (instance == this) instance = null;
        if (MonitorControl.autoResume(this) && MonitorControl.enabled(this)) MonitorControl.status(this, "系统服务已结束，等待重连（已开启自动恢复）");
        else MonitorControl.stop(this, "系统服务已结束，监测停止"); queue.clear(); main.removeCallbacksAndMessages(null);
        ocrExecutor.shutdownNow(); ScreenOcr.release();
        if (processor != null) { processor.removeJavascriptInterface("AndroidStore"); processor.destroy(); processor = null; }
        super.onDestroy();
    }
}
