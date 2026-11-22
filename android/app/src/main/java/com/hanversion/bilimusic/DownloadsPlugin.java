package com.hanversion.bilimusic;

import android.Manifest;
import android.app.DownloadManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.ParcelFileDescriptor;
import android.webkit.WebResourceResponse;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONObject;
import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

@CapacitorPlugin(name = "Downloads", permissions = {
    @Permission(alias = "legacyStorage", strings = { Manifest.permission.WRITE_EXTERNAL_STORAGE })
})
public class DownloadsPlugin extends Plugin {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private static final String INDEX = "bilimusic_download_jobs";
    private static SharedPreferences index(Context context) { return context.getSharedPreferences(INDEX, Context.MODE_PRIVATE); }
    private static DownloadManager manager(Context context) { return (DownloadManager) context.getSystemService(Context.DOWNLOAD_SERVICE); }
    private static boolean valid(String id) { return id != null && id.matches("[a-zA-Z0-9_-]{1,160}"); }

    @PluginMethod public void enqueue(PluginCall call) {
        if (Build.VERSION.SDK_INT <= 28 && getPermissionState("legacyStorage") != PermissionState.GRANTED) {
            requestPermissionForAlias("legacyStorage", call, "storagePermissionResult");
            return;
        }
        enqueueAllowed(call);
    }
    @PermissionCallback private void storagePermissionResult(PluginCall call) {
        if (getPermissionState("legacyStorage") != PermissionState.GRANTED) call.reject("保存音乐需要存储权限，请授权后重试");
        else enqueueAllowed(call);
    }
    private void enqueueAllowed(PluginCall call) {
        executor.execute(() -> {
            try {
                String id = call.getString("id", "");
                String url = call.getString("url", "");
                if (!valid(id) || !(url.startsWith("https://") || url.startsWith("http://"))) throw new IllegalArgumentException();
                JSONObject old = metadata(getContext(), id);
                if (old != null) {
                    JSObject status = status(getContext(), id, old);
                    String state = status.getString("state", "failed");
                    if (!state.equals("failed")) { call.resolve(status); return; }
                    manager(getContext()).remove(old.getLong("downloadId"));
                }
                String filename = call.getString("filename", "audio.m4a").replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_");
                String mime = call.getString("mimeType", "audio/mp4");
                int dot = filename.lastIndexOf('.');
                String extension = dot > 0 && filename.length() - dot <= 8 ? filename.substring(dot) : ".m4a";
                String base = dot > 0 ? filename.substring(0, dot) : filename;
                while ((id + "-" + base + extension).getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 230 && !base.isEmpty()) {
                    base = base.substring(0, base.offsetByCodePoints(base.length(), -1));
                }
                filename = base + extension;
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url))
                    .setTitle(call.getString("title", "BiliMusic 音乐"))
                    .setDescription("保存到 Music/BiliMusic")
                    .setMimeType(mime)
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalPublicDir(Environment.DIRECTORY_MUSIC, "BiliMusic/" + id + "-" + filename)
                    .addRequestHeader("Referer", "https://www.bilibili.com/")
                    .addRequestHeader("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36")
                    .setAllowedOverMetered(true)
                    .setAllowedOverRoaming(false);
                request.allowScanningByMediaScanner();
                long downloadId = manager(getContext()).enqueue(request);
                JSONObject data = new JSONObject().put("downloadId", downloadId).put("mimeType", mime);
                index(getContext()).edit().putString(id, data.toString()).commit();
                call.resolve(status(getContext(), id, data));
            } catch (Exception error) { call.reject("无法创建下载任务，请检查存储空间和权限"); }
        });
    }
    @PluginMethod public void list(PluginCall call) {
        executor.execute(() -> {
            try {
                JSArray jobs = new JSArray();
                for (String id : index(getContext()).getAll().keySet()) {
                    JSONObject data = metadata(getContext(), id);
                    if (data != null) jobs.put(status(getContext(), id, data));
                }
                JSObject result = new JSObject();
                result.put("jobs", jobs); result.put("directory", "Music/BiliMusic/");
                call.resolve(result);
            } catch (Exception error) { call.reject("无法读取下载列表"); }
        });
    }
    @PluginMethod public void remove(PluginCall call) {
        executor.execute(() -> {
            try {
                String id = call.getString("id", "");
                if (!valid(id)) throw new IllegalArgumentException();
                JSONObject data = metadata(getContext(), id);
                if (data != null) manager(getContext()).remove(data.getLong("downloadId"));
                index(getContext()).edit().remove(id).commit();
                call.resolve();
            } catch (Exception error) { call.reject("无法移除下载，请稍后重试"); }
        });
    }
    private static JSONObject metadata(Context context, String id) {
        try { String value = index(context).getString(id, null); return value == null ? null : new JSONObject(value); }
        catch (Exception ignored) { return null; }
    }
    private static JSObject status(Context context, String id, JSONObject data) throws Exception {
        JSObject result = new JSObject();
        result.put("id", id); result.put("received", 0); result.put("total", 0); result.put("state", "failed");
        try (Cursor cursor = manager(context).query(new DownloadManager.Query().setFilterById(data.getLong("downloadId")))) {
            if (cursor != null && cursor.moveToFirst()) {
                int state = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                result.put("received", cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)));
                result.put("total", Math.max(0, cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))));
                if (state == DownloadManager.STATUS_SUCCESSFUL) {
                    try (ParcelFileDescriptor file = manager(context).openDownloadedFile(data.getLong("downloadId"))) {
                        result.put("state", "completed"); result.put("localUrl", "https://localhost/__downloads/" + id);
                    } catch (Exception missing) { result.put("error", "本地文件已被移除，请重新下载"); }
                } else if (state == DownloadManager.STATUS_PENDING) result.put("state", "queued");
                else if (state == DownloadManager.STATUS_RUNNING) result.put("state", "downloading");
                else if (state == DownloadManager.STATUS_PAUSED) result.put("state", "paused");
                else result.put("error", "下载失败（" + cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON)) + "），请重试");
            } else result.put("error", "下载任务已被移除，请重试");
        }
        return result;
    }
    /** Local audio stays behind a same-origin, indexed route with real byte-range support. */
    public static WebResourceResponse openLocal(Context context, String id, String range) {
        ParcelFileDescriptor file = null;
        try {
            JSONObject data = valid(id) ? metadata(context, id) : null;
            if (data == null) return errorResponse(404);
            file = manager(context).openDownloadedFile(data.getLong("downloadId"));
            long size = file.getStatSize(), start = 0, end = size - 1;
            if (range != null) {
                java.util.regex.Matcher match = java.util.regex.Pattern.compile("bytes=(\\d*)-(\\d*)").matcher(range);
                if (!match.matches() || (match.group(1).isEmpty() && match.group(2).isEmpty())) { file.close(); return errorResponse(416); }
                if (match.group(1).isEmpty()) start = Math.max(0, size - Long.parseLong(match.group(2)));
                else { start = Long.parseLong(match.group(1)); if (!match.group(2).isEmpty()) end = Math.min(end, Long.parseLong(match.group(2))); }
            }
            if (size <= 0 || start > end || start >= size) { file.close(); return errorResponse(416); }
            ParcelFileDescriptor.AutoCloseInputStream input = new ParcelFileDescriptor.AutoCloseInputStream(file);
            input.getChannel().position(start);
            final long length = end - start + 1;
            InputStream bounded = new FilterInputStream(input) {
                long remaining = length;
                @Override public int read() throws IOException { if (remaining == 0) return -1; int value = super.read(); if (value >= 0) remaining--; return value; }
                @Override public int read(byte[] b, int off, int len) throws IOException { if (len == 0) return 0; if (remaining == 0) return -1; int read = in.read(b, off, (int) Math.min(len, remaining)); if (read > 0) remaining -= read; return read; }
                @Override public long skip(long count) throws IOException { long skipped = in.skip(Math.min(count, remaining)); remaining -= skipped; return skipped; }
                @Override public int available() throws IOException { return (int) Math.min(remaining, Integer.MAX_VALUE); }
            };
            int code = range == null ? 200 : 206;
            String contentRange = range == null ? null : "bytes " + start + "-" + end + "/" + size;
            Map<String, String> headers = new HashMap<>();
            headers.put("Accept-Ranges", "bytes"); headers.put("Content-Length", String.valueOf(length));
            if (contentRange != null) headers.put("Content-Range", contentRange);
            WebResourceResponse response = new WebResourceResponse(data.optString("mimeType", "audio/mp4"), null,
                RangeResponseInputStream.wrap(bounded, range, code, contentRange, length));
            response.setStatusCodeAndReasonPhrase(code, code == 200 ? "OK" : "Partial Content");
            response.setResponseHeaders(headers);
            return response;
        } catch (Exception error) {
            if (file != null) try { file.close(); } catch (IOException ignored) {}
            return errorResponse(404);
        }
    }
    private static WebResourceResponse errorResponse(int status) {
        WebResourceResponse response = new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
        response.setStatusCodeAndReasonPhrase(status, status == 416 ? "Range Not Satisfiable" : "Not Found");
        return response;
    }
    @Override protected void handleOnDestroy() { executor.shutdown(); super.handleOnDestroy(); }
}
