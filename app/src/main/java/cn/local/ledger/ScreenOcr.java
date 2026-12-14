package cn.local.ledger;

import android.content.Context;
import android.graphics.Bitmap;
import android.util.Log;
import com.googlecode.tesseract.android.TessBaseAPI;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

/**
 * 本机离线 OCR：Tesseract + chi_sim。模型随 APK 打包，运行时不联网。
 * 只在无障碍文字不足时由 ScreenTextService 调用；图片只在内存中处理，不落盘。
 */
final class ScreenOcr {
    private static final String TAG = "OfflineLedger";
    private static final String LANGUAGE = "chi_sim";
    private static TessBaseAPI api;
    private static boolean disabled;

    private ScreenOcr() { }

    static synchronized String recognize(Context context, Bitmap bitmap) {
        if (disabled) return "";
        long started = System.currentTimeMillis();
        MonitorControl.note(context, "ocrStage", "init-start");
        try {
            if (api == null) api = create(context);
        } catch (Throwable error) {
            disabled = true;
            MonitorControl.note(context, "lastOcrStatus", "init:" + error.getClass().getSimpleName() + ":" + error.getMessage());
            return "";
        }
        MonitorControl.note(context, "ocrStage", "init-done " + (System.currentTimeMillis() - started) + "ms");
        try {
            MonitorControl.note(context, "ocrStage", "setimage-start " + bitmap.getWidth() + "x" + bitmap.getHeight());
            api.setImage(bitmap);
            MonitorControl.note(context, "ocrStage", "gettext-start");
            String text = api.getUTF8Text();
            MonitorControl.note(context, "ocrStage", "gettext-done " + (System.currentTimeMillis() - started) + "ms len=" + (text == null ? 0 : text.length()));
            api.clear();
            return text == null ? "" : text.trim();
        } catch (Throwable error) {
            Log.w(TAG, "ocr failed: " + error);
            MonitorControl.note(context, "lastOcrStatus", "run:" + error.getClass().getSimpleName());
            try { api.recycle(); } catch (Throwable ignored) { }
            api = null;
            return "";
        }
    }

    private static TessBaseAPI create(Context context) throws Exception {
        MonitorControl.note(context, "ocrStage", "create-start");
        File dir = new File(context.getFilesDir(), "tessdata");
        if (!dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("无法创建模型目录");
        File data = new File(dir, LANGUAGE + ".traineddata");
        if (!data.isFile() || data.length() < 1024) {
            try (InputStream input = context.getAssets().open("tessdata/" + LANGUAGE + ".traineddata");
                 FileOutputStream output = new FileOutputStream(data)) {
                byte[] buffer = new byte[8192];
                int read;
                while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
            }
        }
        MonitorControl.note(context, "ocrStage", "create-copied len=" + data.length());
        TessBaseAPI created = new TessBaseAPI();
        // tess-two 的 init 要求传入 tessdata 的父目录，自己再拼 tessdata/<lang>.traineddata
        MonitorControl.note(context, "ocrStage", "init-call");
        boolean ok = created.init(context.getFilesDir().getAbsolutePath(), LANGUAGE);
        MonitorControl.note(context, "ocrStage", "init-return " + ok);
        if (!ok) {
            created.recycle();
            throw new IllegalStateException("Tesseract 初始化失败");
        }
        created.setPageSegMode(TessBaseAPI.PageSegMode.PSM_SINGLE_BLOCK);
        MonitorControl.note(context, "ocrStage", "create-done");
        return created;
    }

    static synchronized void release() {
        if (api != null) {
            try { api.recycle(); } catch (Throwable ignored) { }
            api = null;
        }
    }
}
