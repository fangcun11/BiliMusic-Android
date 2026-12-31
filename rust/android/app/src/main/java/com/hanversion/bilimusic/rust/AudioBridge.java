package com.hanversion.bilimusic.rust;

import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.util.Log;

import androidx.core.content.ContextCompat;

/**
 * Rust（JNI）与 Media3 前台播放服务之间的静态桥。
 *
 * Rust 界面线程调用 prepare/play/pause/seek/stop 与位置查询；服务把状态写入静态字段，
 * 通知栏/锁屏按钮通过 nativeOnMediaCommand 回调到 Rust 界面（请求重绘或切歌）。
 */
public final class AudioBridge {

    private static final String TAG = "BiliMusicBridge";

    private static volatile Context appContext;
    private static volatile long positionMs = 0L;
    private static volatile long positionSavedAt = 0L;
    private static volatile long durationMs = 0L;
    private static volatile boolean playing = false;
    private static volatile boolean prepared = false;

    private static native void nativeOnMediaCommand(String command);

    private AudioBridge() {}

    /** 由 Rust 在 android_main 启动时调用，登记 Application Context。 */
    public static synchronized void init(Context context) {
        if (appContext == null && context != null) {
            appContext = context.getApplicationContext();
            Log.i(TAG, "AudioBridge init");
        }
    }

    /** 把解析好的音频直链与曲目信息交给前台服务，并自动开始播放。 */
    public static void prepare(String title, String artist, String coverUrl, String url, String cookie) {
        Context ctx = appContext;
        if (ctx == null || url == null || url.isEmpty()) {
            Log.w(TAG, "prepare ignored: missing context or url");
            return;
        }
        prepared = true;
        playing = false;
        positionMs = 0L;
        positionSavedAt = SystemClock.elapsedRealtime();
        durationMs = 0L;

        Intent intent = new Intent(ctx, PlaybackService.class);
        intent.setAction(PlaybackService.ACTION_PREPARE);
        intent.putExtra(PlaybackService.EXTRA_TITLE, title == null ? "BiliMusic" : title);
        intent.putExtra(PlaybackService.EXTRA_ARTIST, artist == null ? "" : artist);
        intent.putExtra(PlaybackService.EXTRA_COVER, coverUrl == null ? "" : coverUrl);
        intent.putExtra(PlaybackService.EXTRA_URL, url);
        intent.putExtra(PlaybackService.EXTRA_COOKIE, cookie == null ? "" : cookie);
        try {
            ContextCompat.startForegroundService(ctx, intent);
        } catch (Throwable t) {
            Log.e(TAG, "prepare failed", t);
        }
    }

    public static void play() {
        if (!prepared) return;
        sendAction(PlaybackService.ACTION_PLAY);
    }

    public static void pause() {
        if (!prepared) return;
        sendAction(PlaybackService.ACTION_PAUSE);
    }

    public static void stop() {
        Context ctx = appContext;
        boolean hadService = prepared || playing;
        playing = false;
        positionMs = 0L;
        durationMs = 0L;
        prepared = false;
        // 尚未 prepare 过时不要无谓启动服务再 stopSelf，避免与紧接着的 prepare 竞态。
        if (ctx == null || !hadService) return;
        Intent intent = new Intent(ctx, PlaybackService.class);
        intent.setAction(PlaybackService.ACTION_STOP);
        try {
            ctx.startService(intent);
        } catch (Throwable t) {
            Log.w(TAG, "stop failed: " + t);
        }
    }

    public static void seekTo(long ms) {
        Context ctx = appContext;
        if (ctx == null) return;
        long target = Math.max(0L, ms);
        if (durationMs > 0L) target = Math.min(target, durationMs);
        positionMs = target;
        positionSavedAt = SystemClock.elapsedRealtime();
        Intent intent = new Intent(ctx, PlaybackService.class);
        intent.setAction(PlaybackService.ACTION_SEEK);
        intent.putExtra(PlaybackService.EXTRA_POSITION, target);
        try {
            ctx.startService(intent);
        } catch (Throwable t) {
            Log.w(TAG, "seek failed: " + t);
        }
    }

    /** 当前播放位置：由最近一次服务状态 + 时钟外推，供界面按帧读取。 */
    public static long positionMs() {
        long pos = positionMs;
        if (playing) {
            pos += Math.max(0L, SystemClock.elapsedRealtime() - positionSavedAt);
        }
        if (durationMs > 0L) pos = Math.min(pos, durationMs);
        return Math.max(0L, pos);
    }

    public static long durationMs() {
        return durationMs;
    }

    public static boolean isPlaying() {
        return playing;
    }

    private static void sendAction(String action) {
        Context ctx = appContext;
        if (ctx == null) return;
        Intent intent = new Intent(ctx, PlaybackService.class);
        intent.setAction(action);
        try {
            ctx.startService(intent);
        } catch (Throwable t) {
            Log.w(TAG, "startService " + action + " failed: " + t);
            try {
                ContextCompat.startForegroundService(ctx, intent);
            } catch (Throwable t2) {
                Log.e(TAG, "startForegroundService " + action + " failed", t2);
            }
        }
    }

    /** 仅供 PlaybackService 在主线程更新状态。 */
    static void updateState(boolean isPlaying, long position, long duration) {
        positionMs = Math.max(0L, position);
        positionSavedAt = SystemClock.elapsedRealtime();
        if (duration > 0L) durationMs = duration;
        playing = isPlaying;
    }

    /** 仅供 PlaybackService 回调 Rust。 */
    static void notifyRust(String command) {
        try {
            nativeOnMediaCommand(command);
        } catch (Throwable t) {
            Log.w(TAG, "native callback failed: " + t);
        }
    }
}
