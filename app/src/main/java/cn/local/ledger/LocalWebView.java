package cn.local.ledger;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

final class LocalWebView {
    private static final Set<String> ASSETS = new HashSet<>(Arrays.asList("index.html", "worker.html", "core.js", "repository.js", "app.js", "worker.js", "app.css"));
    private static boolean allowed(Uri uri) {
        if (!"file".equals(uri.getScheme())) return false;
        String path = uri.getPath();
        return path != null && path.startsWith("/android_asset/") && ASSETS.contains(path.substring("/android_asset/".length()));
    }
    @SuppressWarnings("deprecation")
    static WebView create(Context context, LedgerBridge bridge) {
        WebView view = new WebView(context);
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setBlockNetworkLoads(true);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        view.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest request) { return true; }
            @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest request) {
                if (allowed(request.getUrl())) return null;
                return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
            }
        });
        view.addJavascriptInterface(bridge, "AndroidStore");
        return view;
    }
}
