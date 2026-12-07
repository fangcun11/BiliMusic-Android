package com.hanversion.bilimusic;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.WebResourceResponse;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 自动缓存（私有目录）。
 *
 * 与「下载」分开：下载写公共 Music/BiliMusic 属于用户资产，由 DownloadManager 管理；
 * 自动缓存只落在 getCacheDir()，随容量上限按最近播放时间淘汰，卸载 App 即清空。
 */
@CapacitorPlugin(name = "AutoCache")
public class AutoCachePlugin extends Plugin {
    private static final String INDEX = "bilimusic_audio_cache";
    private static final String DIRECTORY = "bilimusic-cache";
    private static final String USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    /** 下载占用的线程池：只跑 enqueue，长任务不会堵住元数据查询。 */
    private final ExecutorService executor = Executors.newFixedThreadPool(2);
    /** 元数据线程池：list / touch / trim / remove / clear 必须随时能响应。 */
    private final ExecutorService meta = Executors.newSingleThreadExecutor();
    private static final Set<String> running = ConcurrentHashMap.newKeySet();

    private static SharedPreferences index(Context context) {
        return context.getSharedPreferences(INDEX, Context.MODE_PRIVATE);
    }

    private static File directory(Context context) {
        File dir = new File(context.getCacheDir(), DIRECTORY);
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private static boolean valid(String id) {
        return id != null && id.matches("[a-zA-Z0-9_-]{1,160}");
    }

    private static String extension(String mime) {
        if (mime != null) {
            if (mime.contains("mp4") && mime.startsWith("video/")) return ".mp4";
            if (mime.contains("flac")) return ".flac";
            if (mime.contains("mpeg")) return ".mp3";
        }
        return ".m4a";
    }

    private static JSONObject entry(Context context, String id) {
        try {
            String value = index(context).getString(id, null);
            return value == null ? null : new JSONObject(value);
        } catch (Exception ignored) {
            return null;
        }
    }

    private static synchronized void write(Context context, String id, JSONObject value) {
        index(context).edit().putString(id, value.toString()).apply();
    }

    private static synchronized void removeEntry(Context context, String id) {
        JSONObject entry = entry(context, id);
        if (entry != null) {
            File file = new File(directory(context), entry.optString("name", ""));
            if (file.exists()) //noinspection ResultOfMethodCallIgnored
                file.delete();
        }
        index(context).edit().remove(id).apply();
    }

    private static long sizeOf(Context context, String id) {
        JSONObject entry = entry(context, id);
        if (entry == null) return 0;
        File file = new File(directory(context), entry.optString("name", ""));
        return file.exists() ? file.length() : 0;
    }

    private static long totalSize(Context context) {
        long total = 0;
        for (String id : index(context).getAll().keySet()) total += sizeOf(context, id);
        return total;
    }

    private static long lastUsed(Context context, String id) {
        JSONObject entry = entry(context, id);
        return entry == null ? 0 : entry.optLong("lastUsed", 0);
    }

    /**
     * 超出上限时从最久未播放的开始删；正在下载的条目跳过，避免刚下完就被自己删掉。
     */
    private static synchronized void trim(Context context, long limitBytes) {
        if (limitBytes <= 0) return;
        long total = totalSize(context);
        if (total <= limitBytes) return;
        List<String> ids = new ArrayList<>(index(context).getAll().keySet());
        ids.sort(Comparator.comparingLong(id -> lastUsed(context, id)));
        for (String id : ids) {
            if (total <= limitBytes) break;
            if (running.contains(id)) continue;
            long size = sizeOf(context, id);
            if (size <= 0) continue;
            removeEntry(context, id);
            total -= size;
        }
    }

    @PluginMethod
    public void enqueue(PluginCall call) {
        String id = call.getString("id", "");
        String url = call.getString("url", "");
        String mime = call.getString("mimeType", "audio/mp4");
        Double limitValue = call.getDouble("limitBytes", 0d);
        long limit = limitValue == null ? 0 : limitValue.longValue();
        if (!valid(id) || url == null || url.isEmpty()) {
            call.reject("缓存参数无效");
            return;
        }
        if (entry(getContext(), id) != null && sizeOf(getContext(), id) > 0) {
            touch(getContext(), id);
            JSObject result = new JSObject().put("id", id).put("state", "cached").put("size", sizeOf(getContext(), id));
            call.resolve(result);
            return;
        }
        if (!running.add(id)) {
            call.resolve(new JSObject().put("id", id).put("state", "downloading"));
            return;
        }
        executor.execute(() -> {
            File temp = new File(directory(getContext()), id + ".part");
            try {
                long size = download(url, temp);
                if (limit > 0 && size > limit) {
                    //noinspection ResultOfMethodCallIgnored
                    temp.delete();
                    call.resolve(new JSObject().put("id", id).put("state", "too-large").put("size", size));
                    return;
                }
                if (!temp.exists() || temp.length() <= 0) throw new IOException("empty");
                String name = id + extension(mime);
                File target = new File(directory(getContext()), name);
                if (target.exists()) //noinspection ResultOfMethodCallIgnored
                    target.delete();
                if (!temp.renameTo(target)) throw new IOException("rename");
                JSONObject value = new JSONObject()
                    .put("name", name)
                    .put("mimeType", mime)
                    .put("addedAt", System.currentTimeMillis())
                    .put("lastUsed", System.currentTimeMillis());
                write(getContext(), id, value);
                trim(getContext(), limit);
                call.resolve(new JSObject().put("id", id).put("state", "cached").put("size", target.length()));
            } catch (Exception error) {
                //noinspection ResultOfMethodCallIgnored
                temp.delete();
                call.reject("缓存失败，请稍后重试");
            } finally {
                running.remove(id);
            }
        });
    }

    private static long download(String url, File target) throws IOException {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(url).openConnection();
            connection.setConnectTimeout(15000);
            connection.setReadTimeout(30000);
            connection.setRequestProperty("Referer", "https://www.bilibili.com/");
            connection.setRequestProperty("User-Agent", USER_AGENT);
            connection.setRequestProperty("Accept-Encoding", "identity");
            int code = connection.getResponseCode();
            if (code != 200 && code != 206) throw new IOException("http " + code);
            long expected = connection.getContentLengthLong();
            try (InputStream input = connection.getInputStream(); FileOutputStream output = new FileOutputStream(target)) {
                byte[] buffer = new byte[16384];
                int read;
                while ((read = input.read(buffer)) != -1) output.write(buffer, 0, read);
                output.flush();
            }
            if (expected > 0 && target.length() != expected) throw new IOException("length mismatch");
            return target.length();
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static synchronized void touch(Context context, String id) {
        JSONObject entry = entry(context, id);
        if (entry == null) return;
        try {
            entry.put("lastUsed", System.currentTimeMillis());
            write(context, id, entry);
        } catch (Exception ignored) {
        }
    }

    @PluginMethod
    public void touch(PluginCall call) {
        String id = call.getString("id", "");
        if (!valid(id)) {
            call.reject("缓存参数无效");
            return;
        }
        meta.execute(() -> {
            touch(getContext(), id);
            call.resolve();
        });
    }

    @PluginMethod
    public void list(PluginCall call) {
        meta.execute(() -> {
        JSArray files = new JSArray();
        long total = 0;
        for (String id : index(getContext()).getAll().keySet()) {
            long size = sizeOf(getContext(), id);
            if (size <= 0) continue;
            total += size;
            files.put(new JSObject().put("id", id).put("size", size).put("lastUsed", lastUsed(getContext(), id)));
        }
        call.resolve(new JSObject().put("files", files).put("total", total));
        });
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String id = call.getString("id", "");
        if (!valid(id)) {
            call.reject("缓存参数无效");
            return;
        }
        meta.execute(() -> {
            removeEntry(getContext(), id);
            call.resolve();
        });
    }

    @PluginMethod
    public void trim(PluginCall call) {
        Double limit = call.getDouble("limitBytes", 0d);
        meta.execute(() -> {
            trim(getContext(), limit == null ? 0L : limit.longValue());
            call.resolve(new JSObject().put("total", totalSize(getContext())));
        });
    }

    @PluginMethod
    public void clear(PluginCall call) {
        meta.execute(() -> {
            for (String id : new ArrayList<>(index(getContext()).getAll().keySet())) removeEntry(getContext(), id);
            File[] leftover = directory(getContext()).listFiles();
            if (leftover != null) for (File file : leftover) //noinspection ResultOfMethodCallIgnored
                file.delete();
            call.resolve();
        });
    }

    /** 与 /__downloads/ 相同的同源路由，带真实 Range 支持，供 <audio> 拖动进度。 */
    public static WebResourceResponse openLocal(Context context, String id, String range) {
        FileInputStream input = null;
        try {
            JSONObject entry = valid(id) ? entry(context, id) : null;
            if (entry == null) return errorResponse(404);
            File file = new File(directory(context), entry.optString("name", ""));
            if (!file.exists()) return errorResponse(404);
            long size = file.length(), start = 0, end = size - 1;
            if (range != null) {
                java.util.regex.Matcher match = java.util.regex.Pattern.compile("bytes=(\\d*)-(\\d*)").matcher(range);
                if (!match.matches() || (match.group(1).isEmpty() && match.group(2).isEmpty())) return errorResponse(416);
                if (match.group(1).isEmpty()) start = Math.max(0, size - Long.parseLong(match.group(2)));
                else {
                    start = Long.parseLong(match.group(1));
                    if (!match.group(2).isEmpty()) end = Math.min(end, Long.parseLong(match.group(2)));
                }
            }
            if (size <= 0 || start > end || start >= size) return errorResponse(416);
            input = new FileInputStream(file);
            input.getChannel().position(start);
            final long length = end - start + 1;
            InputStream bounded = new FilterInputStream(input) {
                long remaining = length;

                @Override
                public int read() throws IOException {
                    if (remaining == 0) return -1;
                    int value = super.read();
                    if (value >= 0) remaining--;
                    return value;
                }

                @Override
                public int read(byte[] b, int off, int len) throws IOException {
                    if (len == 0) return 0;
                    if (remaining == 0) return -1;
                    int read = in.read(b, off, (int) Math.min(len, remaining));
                    if (read > 0) remaining -= read;
                    return read;
                }

                @Override
                public long skip(long count) throws IOException {
                    long skipped = in.skip(Math.min(count, remaining));
                    remaining -= skipped;
                    return skipped;
                }

                @Override
                public int available() throws IOException {
                    return (int) Math.min(remaining, Integer.MAX_VALUE);
                }
            };
            int code = range == null ? 200 : 206;
            String contentRange = range == null ? null : "bytes " + start + "-" + end + "/" + size;
            Map<String, String> headers = new HashMap<>();
            headers.put("Accept-Ranges", "bytes");
            headers.put("Content-Length", String.valueOf(length));
            if (contentRange != null) headers.put("Content-Range", contentRange);
            WebResourceResponse response = new WebResourceResponse(entry.optString("mimeType", "audio/mp4"), null,
                RangeResponseInputStream.wrap(bounded, range, code, contentRange, length));
            response.setStatusCodeAndReasonPhrase(code, code == 200 ? "OK" : "Partial Content");
            response.setResponseHeaders(headers);
            return response;
        } catch (Exception error) {
            if (input != null) try {
                input.close();
            } catch (IOException ignored) {
            }
            return errorResponse(404);
        }
    }

    private static WebResourceResponse errorResponse(int status) {
        WebResourceResponse response = new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
        response.setStatusCodeAndReasonPhrase(status, status == 416 ? "Range Not Satisfiable" : "Not Found");
        return response;
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdown();
        meta.shutdown();
        super.handleOnDestroy();
    }
}
