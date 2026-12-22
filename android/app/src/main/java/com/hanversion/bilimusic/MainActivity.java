package com.hanversion.bilimusic;

import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.view.Window;

import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        enableEdgeToEdge();
        BiliCookieStore.init(this);
        registerPlugin(MediaBridgePlugin.class);
        registerPlugin(WebdavPlugin.class);
        registerPlugin(DownloadsPlugin.class);
        registerPlugin(AutoCachePlugin.class);
        super.onCreate(savedInstanceState);
        // 从创建阶段就隐藏状态栏与底部导航条，避免首帧闪一下系统栏
        hideSystemBars();
        // 冷启动时 CookieManager 还没从磁盘恢复，先用持久层同步回灌，
        // 保证启动后的第一次 nav 检查就带上登录态
        BiliCookieStore.injectInto(CookieManager.getInstance());
    }

    @Override
    public void onResume() {
        super.onResume();
        hideSystemBars();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            // 切回前台/退出软键盘后系统栏可能重新出现，稍等焦点稳定再隐藏一次
            getWindow().getDecorView().postDelayed(this::hideSystemBars, 120);
        }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        hideSystemBars();
    }

    /**
     * 沉浸式全屏：隐藏顶部状态栏与底部手势导航条（含白色手势横条）。
     * 使用 BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE：从边缘滑动时系统栏临时浮出，
     * 随后自动隐藏，不会把界面永久挤回非全屏。
     */
    private void hideSystemBars() {
        Window window = getWindow();
        WindowCompat.setDecorFitsSystemWindows(window, false);
        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }
    }

    @Override
    public void onStop() {
        super.onStop();
        // 进程可能随时被系统回收，离开前台时把登录 cookie 落盘
        CookieManager manager = CookieManager.getInstance();
        BiliCookieStore.captureFrom(manager);
        manager.flush();
    }

    /**
     * edge-to-edge：内容画到状态栏与手势条下方。
     *
     * Capacitor 8 的 SystemBars 插件只负责拦 insets 并把安全区注入 CSS，
     * 它不会主动让窗口铺满系统栏，所以要壳里自己开。targetSdk 35+ 在 Android 15
     * 上已被系统强制，这里补的是 Android 10~14：否则安全区恒为 0、页面被系统栏挤住。
     * 系统栏保持透明，图标深浅由前端 SystemBars.setStyle 切换。
     */
    @SuppressWarnings("deprecation")
    private void enableEdgeToEdge() {
        Window window = getWindow();
        // WindowCompat 自带低版本降级，Android 8/9 也能铺到系统栏下
        WindowCompat.setDecorFitsSystemWindows(window, false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            // Android 10+ 默认给透明导航条加半透明遮罩，会让底部发灰
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP
            && Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM) {
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        // Capacitor 的 BridgeWebViewClient 负责本地资源与路由，必须保留其行为；
        // 在其上包一层 B 站代理：非 B 站请求走父类原逻辑。
        Bridge b = getBridge();
        if (b != null) {
            MediaBridge.attach(b);
            b.setWebViewClient(new BiliProxyWebViewClient(b));
        }
    }

    /**
     * B 站请求代理：等价于桌面端 Electron 的 webRequest.onBeforeSendHeaders。
     *
     * WebView 内的 fetch/XHR/audio/img 不能自定义 Referer/Origin（会触发 CORS
     * 或音频 CDN 403），因此在原生层拦截请求、换头发出去，再伪造 CORS 头回给 WebView。
     */
    private static class BiliProxyWebViewClient extends BridgeWebViewClient {

        BiliProxyWebViewClient(Bridge bridge) {
            super(bridge);
        }

        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            String url = request.getUrl().toString();
            if ("localhost".equals(request.getUrl().getHost())
                && request.getUrl().getPath().startsWith("/__bili_audio")) {
                // 音频统一从本地同源占位地址进入代理：避免 CDN 直链在 WebView 媒体管线里
                // 因跨域 / octet-stream MIME / 缺 Referer 被判为“不支持的音源”。
                String target = request.getUrl().getQueryParameter("u");
                if (target != null && target.startsWith("https://") && isBiliUrl(target)) {
                    try {
                        return proxyRequest(request, target);
                    } catch (Exception e) {
                        Log.w("BiliMusicProxy", "Audio proxy failed", e);
                    }
                }
                return new WebResourceResponse("text/plain", "utf-8", 502, "Bad Gateway",
                    null, new ByteArrayInputStream(new byte[0]));
            }
            if ("localhost".equals(request.getUrl().getHost()) && request.getUrl().getPath().startsWith("/__downloads/")) {
                String range = null;
                for (Map.Entry<String, String> header : request.getRequestHeaders().entrySet()) {
                    if ("Range".equalsIgnoreCase(header.getKey())) range = header.getValue();
                }
                return DownloadsPlugin.openLocal(view.getContext(), request.getUrl().getLastPathSegment(), range);
            }
            if ("localhost".equals(request.getUrl().getHost()) && request.getUrl().getPath().startsWith("/__cache/")) {
                String range = null;
                for (Map.Entry<String, String> header : request.getRequestHeaders().entrySet()) {
                    if ("Range".equalsIgnoreCase(header.getKey())) range = header.getValue();
                }
                return AutoCachePlugin.openLocal(view.getContext(), request.getUrl().getLastPathSegment(), range);
            }
            if (isBiliUrl(url)) {
                try {
                    return proxyRequest(request, url);
                } catch (Exception e) {
                    Log.w("BiliMusicProxy", "Proxy failed for host " + request.getUrl().getHost(), e);
                    return null;
                }
            }
            return super.shouldInterceptRequest(view, request);
        }

        private static boolean isBiliUrl(String url) {
            return url.startsWith("https://api.bilibili.com")
                || url.startsWith("https://passport.bilibili.com")
                || url.contains(".hdslb.com")
                || url.contains(".bilivideo.com")
                || url.contains(".bilivideo.cn")
                || url.contains(".szbdyd.com")
                || url.contains(".nexitech.cn")
                || url.contains(".akamaized.net")
                || url.contains(".biliapi.net");
        }

        private static WebResourceResponse proxyRequest(WebResourceRequest request, String url) throws Exception {
            Map<String, String> reqHeaders = request.getRequestHeaders();
            // WebView 返回普通 Map，HTTP 头名却不区分大小写（可能是 range）。
            // 漏传时 CDN 返回完整文件，长音频 seek 就会退化为从头下载。
            String range = getHeader(reqHeaders, "Range");

            // 拦截请求不走 WebView 自动 Cookie 管线，必须从 CookieManager 主动取
            String cookie = null;
            try {
                cookie = CookieManager.getInstance().getCookie(url);
            } catch (Exception ignored) {
            }
            if (cookie == null || cookie.isEmpty()) cookie = BiliCookieStore.storedHeader();

            // 音频流是 CDN 重定向链；带 Range 的请求 HttpURLConnection 不自动跟随，手动跟
            String currentUrl = url;
            HttpURLConnection conn = null;
            int code = -1;
            for (int redirect = 0; redirect < 6; redirect++) {
                if (conn != null) conn.disconnect();
                conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                conn.setRequestProperty("User-Agent", DESKTOP_UA);
                conn.setRequestProperty("Referer", "https://www.bilibili.com");
                conn.setRequestProperty("Origin", "https://www.bilibili.com");
                // 保持字节偏移、Content-Length 与实际流一致，禁止透明 gzip 解压。
                conn.setRequestProperty("Accept-Encoding", "identity");
                if (cookie != null && !cookie.isEmpty()) conn.setRequestProperty("Cookie", cookie);
                if (range != null && !range.isEmpty()) conn.setRequestProperty("Range", range);
                // 媒体流（带 Range 的 seek 请求）：长音频定位到几百 MB 偏移时
                // CDN 首字节可能远超 30s，读超时放宽到 5 分钟；普通 API 维持 30s
                boolean isMediaRange = range != null && !range.isEmpty();
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(isMediaRange ? 300000 : 30000);

                code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_PERM
                    || code == HttpURLConnection.HTTP_MOVED_TEMP
                    || code == 307 || code == 308) {
                    String location = conn.getHeaderField("Location");
                    if (location == null) break;
                    currentUrl = new URL(new URL(currentUrl), location).toString();
                    continue;
                }
                break;
            }

            String contentType = conn.getContentType();
            String mimeType = mediaMimeFor(currentUrl, contentType, code);
            if (range != null || mimeType.startsWith("audio/") || mimeType.startsWith("video/")) {
                Log.d("BiliMusicMedia", "Range=" + range + ", status=" + code
                    + ", mime=" + mimeType + ", Content-Range=" + conn.getHeaderField("Content-Range"));
            }

            Map<String, String> headers = new HashMap<>();
            // 伪造 CORS：credentials:'include' 时 ACAO 必须是具体来源，不能是 *
            String origin = getHeader(reqHeaders, "Origin");
            headers.put("Access-Control-Allow-Origin", origin != null && !origin.isEmpty()
                ? origin : "https://localhost");
            headers.put("Access-Control-Allow-Credentials", "true");

            // 只透传 WebView 媒体加载需要的头
            for (Map.Entry<String, List<String>> entry : conn.getHeaderFields().entrySet()) {
                String key = entry.getKey();
                if (key == null || entry.getValue().isEmpty()) continue;
                String lower = key.toLowerCase(Locale.ROOT);
                if (lower.equals("content-range")) {
                    headers.put("Content-Range", entry.getValue().get(0));
                } else if (lower.equals("content-length")) {
                    headers.put("Content-Length", entry.getValue().get(0));
                } else if (lower.equals("accept-ranges")) {
                    headers.put("Accept-Ranges", entry.getValue().get(0));
                } else if (lower.equals("set-cookie")) {
                    // 代理响应不进 WebView Cookie 管线，登录态 Cookie（SESSDATA 等）
                    // 必须手动写进 CookieManager，否则后续请求带不上登录态
                    for (String cookieValue : entry.getValue()) {
                        setCookie(currentUrl, cookieValue);
                    }
                }
            }

            InputStream openedStream;
            try {
                openedStream = conn.getInputStream();
            } catch (Exception e) {
                // 错误响应必须保留真实状态和内容，不能把空流与原 Content-Length
                // 拼成 502；否则媒体加载器会等待永远不会到达的字节。
                openedStream = conn.getErrorStream();
                if (openedStream == null) {
                    conn.disconnect();
                    throw e;
                }
            }
            final InputStream rawStream = RangeResponseInputStream.wrap(openedStream, range, code,
                conn.getHeaderField("Content-Range"), conn.getContentLengthLong());

            // 媒体流必须透传 close：WebView seek 时 abort 旧请求会 close 流，
            // close 同步 disconnect 释放后端 CDN 连接。
            final HttpURLConnection connRef = conn;
            InputStream managed = new InputStream() {
                private final InputStream delegate = rawStream;

                @Override
                public int read() throws java.io.IOException {
                    return delegate.read();
                }

                @Override
                public int read(byte[] b) throws java.io.IOException {
                    return delegate.read(b);
                }

                @Override
                public int read(byte[] b, int off, int len) throws java.io.IOException {
                    return delegate.read(b, off, len);
                }

                @Override
                public long skip(long count) throws java.io.IOException {
                    return delegate.skip(count);
                }

                @Override
                public int available() throws java.io.IOException {
                    return delegate.available();
                }

                @Override
                public void close() throws java.io.IOException {
                    try {
                        delegate.close();
                    } finally {
                        connRef.disconnect();
                    }
                }
            };

            WebResourceResponse resp = new WebResourceResponse(mimeType, null, managed);
            resp.setStatusCodeAndReasonPhrase(code, reasonFor(code));
            resp.setResponseHeaders(headers);
            return resp;
        }

        /**
         * B 站音频 CDN 对 .m4s 返回 application/octet-stream，WebView 媒体管线
         * 会据此判为不支持的源；这里按文件扩展名恢复真实媒体类型，
         * 与 Web 端 /api/bili/audio 强制 audio/mp4 的行为保持一致。
         */
        private static String mediaMimeFor(String url, String contentType, int code) {
            String mime = contentType == null ? "" : contentType.trim();
            int semi = mime.indexOf(';');
            if (semi >= 0) mime = mime.substring(0, semi).trim();
            String lower = mime.toLowerCase(Locale.ROOT);
            if (code != 200 && code != 206) {
                return lower.isEmpty() ? "application/octet-stream" : lower;
            }
            String path = "";
            try {
                path = new URL(url).getPath().toLowerCase(Locale.ROOT);
            } catch (Exception ignored) {
            }
            String inferred = "";
            if (path.endsWith(".flac")) inferred = "audio/flac";
            else if (path.endsWith(".m4s") || path.endsWith(".m4a")) inferred = "audio/mp4";
            else if (path.endsWith(".mp3")) inferred = "audio/mpeg";
            else if (path.endsWith(".aac")) inferred = "audio/aac";
            else if (path.endsWith(".mp4")) inferred = "video/mp4";
            if (inferred.isEmpty()) return lower.isEmpty() ? "application/octet-stream" : lower;
            if (lower.isEmpty() || lower.equals("application/octet-stream")
                || lower.equals("binary/octet-stream") || lower.equals("text/plain")) {
                return inferred;
            }
            return lower;
        }

        private static String getHeader(Map<String, String> headers, String name) {
            for (Map.Entry<String, String> entry : headers.entrySet()) {
                if (name.equalsIgnoreCase(entry.getKey())) return entry.getValue();
            }
            return null;
        }

        private static void setCookie(String url, String cookieValue) {
            try {
                // 只保留 name=value；Domain/Path 等属性由 CookieManager 自行处理
                String pair = cookieValue.split(";")[0].trim();
                if (pair.isEmpty()) return;
                BiliCookieStore.acceptSetCookie(cookieValue);
                CookieManager cm = CookieManager.getInstance();
                // 统一写到 bilibili.com 主域，避免 cookie 的 Path 被限定在当前接口路径
                String target = "https://www.bilibili.com";
                cm.setCookie(target, pair + "; Domain=.bilibili.com; Path=/; Secure");
                // flush 需要在主线程调用，持久化到磁盘
                new Handler(Looper.getMainLooper()).post(() -> cm.flush());
            } catch (Exception ignored) {
            }
        }
    }

    private static final String DESKTOP_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    private static String reasonFor(int code) {
        switch (code) {
            case 200: return "OK";
            case 206: return "Partial Content";
            case 302: return "Found";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 502: return "Bad Gateway";
            default: return "Status " + code;
        }
    }
}
