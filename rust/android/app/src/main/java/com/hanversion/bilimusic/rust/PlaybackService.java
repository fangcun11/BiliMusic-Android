package com.hanversion.bilimusic.rust;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.ProgressiveMediaSource;

import java.util.HashMap;
import java.util.Map;

/**
 * Media3 ExoPlayer 前台播放服务 + MediaSessionCompat 通知栏/锁屏控制。
 *
 * 音频 URL 从 Rust 解析得到的 B 站 playurl 直接传入；服务负责带 Referer/Origin/UA 请求，
 * 并在播放中把位置/时长/状态同步给 AudioBridge 供 Rust 界面读取。
 */
public class PlaybackService extends Service implements Player.Listener {

    private static final String TAG = "BiliMusicPlayback";
    private static final String CHANNEL_ID = "bilimusic_rust_playback";
    private static final int NOTIFICATION_ID = 2001;
    private static final String UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

    public static final String ACTION_PREPARE = "com.hanversion.bilimusic.rust.PREPARE";
    public static final String ACTION_PLAY = "com.hanversion.bilimusic.rust.PLAY";
    public static final String ACTION_PAUSE = "com.hanversion.bilimusic.rust.PAUSE";
    public static final String ACTION_SEEK = "com.hanversion.bilimusic.rust.SEEK";
    public static final String ACTION_STOP = "com.hanversion.bilimusic.rust.STOP";
    public static final String ACTION_PREV = "com.hanversion.bilimusic.rust.PREV";
    public static final String ACTION_NEXT = "com.hanversion.bilimusic.rust.NEXT";

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_ARTIST = "artist";
    public static final String EXTRA_COVER = "cover";
    public static final String EXTRA_URL = "url";
    public static final String EXTRA_COOKIE = "cookie";
    public static final String EXTRA_POSITION = "position";

    private ExoPlayer player;
    private DefaultDataSource.Factory dataSourceFactory;
    private MediaSessionCompat mediaSession;
    private final Handler handler = new Handler(Looper.getMainLooper());

    private String title = "BiliMusic";
    private String artist = "";
    private String coverUrl = "";
    private String cookie = "";
    private boolean foregroundStarted = false;
    private Bitmap fallbackArtwork;

    private final Runnable progressTick = new Runnable() {
        @Override
        public void run() {
            if (player == null) return;
            long duration = currentDuration();
            AudioBridge.updateState(player.isPlaying(), Math.max(0L, player.getCurrentPosition()), duration);
            if (player.isPlaying()) {
                handler.postDelayed(this, 500L);
            }
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
        Drawable icon = getApplicationInfo().loadIcon(getPackageManager());
        fallbackArtwork = Bitmap.createBitmap(512, 512, Bitmap.Config.ARGB_8888);
        icon.setBounds(0, 0, 512, 512);
        icon.draw(new Canvas(fallbackArtwork));

        mediaSession = new MediaSessionCompat(this, "BiliMusicRust");
        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            @Override
            public void onPlay() {
                if (player == null) return;
                resumePlayer();
                updateNotification();
                AudioBridge.notifyRust("state");
            }

            @Override
            public void onPause() {
                if (player == null) return;
                player.setPlayWhenReady(false);
                updateNotification();
                AudioBridge.notifyRust("state");
            }

            @Override
            public void onSkipToNext() {
                pauseForQueueChange();
                AudioBridge.notifyRust("next");
            }

            @Override
            public void onSkipToPrevious() {
                pauseForQueueChange();
                AudioBridge.notifyRust("prev");
            }

            @Override
            public void onSeekTo(long position) {
                if (player == null) return;
                long target = Math.max(0L, position);
                long duration = currentDuration();
                if (duration > 0L) target = Math.min(target, duration);
                player.seekTo(target);
                AudioBridge.updateState(player.isPlaying(), target, duration);
                updatePlaybackState();
                AudioBridge.notifyRust("seek");
            }

            @Override
            public void onStop() {
                stopPlaybackAndSelf();
            }
        });
        mediaSession.setActive(true);
    }

    private void pauseForQueueChange() {
        if (player != null) {
            player.setPlayWhenReady(false);
            long duration = currentDuration();
            AudioBridge.updateState(false, Math.max(0L, player.getCurrentPosition()), duration);
        }
        updatePlaybackState();
        updateNotification();
    }

    private void ensurePlayer() {
        if (player != null) return;
        Map<String, String> headers = new HashMap<>();
        headers.put("Referer", "https://www.bilibili.com/");
        headers.put("Origin", "https://www.bilibili.com");
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
            .setUserAgent(UA)
            .setConnectTimeoutMs(15000)
            .setReadTimeoutMs(25000)
            .setAllowCrossProtocolRedirects(true)
            .setDefaultRequestProperties(headers);
        dataSourceFactory = new DefaultDataSource.Factory(this, http);

        AudioAttributes attrs = new AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build();
        player = new ExoPlayer.Builder(this)
            .setAudioAttributes(attrs, true)
            .build();
        player.setHandleAudioBecomingNoisy(true);
        player.setWakeMode(C.WAKE_MODE_LOCAL);
        player.addListener(this);
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        if (intent == null || intent.getAction() == null) {
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        switch (action) {
            case ACTION_PREPARE:
                handlePrepare(intent);
                break;
            case ACTION_PLAY:
                if (player != null) {
                    resumePlayer();
                    ensureForeground();
                    updateNotification();
                    AudioBridge.notifyRust("state");
                }
                break;
            case ACTION_PAUSE:
                if (player != null) {
                    player.setPlayWhenReady(false);
                    syncState();
                    updateNotification();
                    AudioBridge.notifyRust("state");
                }
                break;
            case ACTION_SEEK:
                if (player != null) {
                    long target = Math.max(0L, intent.getLongExtra(EXTRA_POSITION, 0L));
                    player.seekTo(target);
                    syncState();
                    AudioBridge.notifyRust("seek");
                }
                break;
            case ACTION_STOP:
                stopPlaybackAndSelf();
                break;
            case ACTION_PREV:
                pauseForQueueChange();
                AudioBridge.notifyRust("prev");
                break;
            case ACTION_NEXT:
                pauseForQueueChange();
                AudioBridge.notifyRust("next");
                break;
            default:
                Log.w(TAG, "unknown action: " + action);
                break;
        }
        return START_NOT_STICKY;
    }

    private void handlePrepare(Intent intent) {
        String url = intent.getStringExtra(EXTRA_URL);
        if (url == null || url.isEmpty()) {
            Log.w(TAG, "prepare without url");
            return;
        }
        title = nullToDefault(intent.getStringExtra(EXTRA_TITLE), "BiliMusic");
        artist = nullToDefault(intent.getStringExtra(EXTRA_ARTIST), "");
        coverUrl = nullToDefault(intent.getStringExtra(EXTRA_COVER), "");
        cookie = nullToDefault(intent.getStringExtra(EXTRA_COOKIE), "");

        ensurePlayer();
        // startForegroundService 之后必须尽快进入前台；先带当前元数据展示通知。
        ensureForeground();

        handler.removeCallbacks(progressTick);
        player.stop();
        player.clearMediaItems();

        MediaItem item = new MediaItem.Builder()
            .setUri(Uri.parse(url))
            .setMediaMetadata(new MediaMetadata.Builder()
                .setTitle(title)
                .setArtist(artist)
                .build())
            .build();
        ProgressiveMediaSource.Factory factory = new ProgressiveMediaSource.Factory(dataSourceFactory);
        player.setMediaSource(factory.createMediaSource(item));
        player.prepare();
        player.setPlayWhenReady(true);

        updateMetadata();
        syncState();
        updateNotification();
        scheduleProgress();
        AudioBridge.notifyRust("state");
    }

    private static String nullToDefault(String value, String fallback) {
        return value == null ? fallback : value;
    }

    private void resumePlayer() {
        if (player == null) return;
        long duration = currentDuration();
        if (player.getPlaybackState() == Player.STATE_ENDED
            || (duration > 0L && player.getCurrentPosition() >= duration - 200L)) {
            player.seekTo(0L);
        }
        player.setPlayWhenReady(true);
    }

    private long currentDuration() {
        if (player == null) return 0L;
        long d = player.getDuration();
        if (d == C.TIME_UNSET || d < 0L) return 0L;
        return d;
    }

    private void syncState() {
        if (player == null) return;
        long duration = currentDuration();
        AudioBridge.updateState(player.isPlaying(), Math.max(0L, player.getCurrentPosition()), duration);
        updatePlaybackState();
        scheduleProgress();
    }

    private void scheduleProgress() {
        handler.removeCallbacks(progressTick);
        if (player != null && player.isPlaying()) {
            handler.postDelayed(progressTick, 500L);
        }
    }

    private void updatePlaybackState() {
        if (mediaSession == null || player == null) return;
        long duration = currentDuration();
        PlaybackStateCompat state = new PlaybackStateCompat.Builder()
            .setActions(
                PlaybackStateCompat.ACTION_PLAY
                    | PlaybackStateCompat.ACTION_PAUSE
                    | PlaybackStateCompat.ACTION_PLAY_PAUSE
                    | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
                    | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
                    | PlaybackStateCompat.ACTION_SEEK_TO
                    | PlaybackStateCompat.ACTION_STOP)
            .setState(
                player.isPlaying() ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED,
                Math.max(0L, player.getCurrentPosition()),
                player.isPlaying() ? 1f : 0f)
            .build();
        mediaSession.setPlaybackState(state);
        if (duration > 0L) {
            AudioBridge.updateState(player.isPlaying(), Math.max(0L, player.getCurrentPosition()), duration);
        }
    }

    private void updateMetadata() {
        if (mediaSession == null) return;
        mediaSession.setMetadata(new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
            .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_SUBTITLE, artist)
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, currentDuration())
            .putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, fallbackArtwork)
            .putBitmap(MediaMetadataCompat.METADATA_KEY_ART, fallbackArtwork)
            .putBitmap(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON, fallbackArtwork)
            .build());
    }

    private void ensureForeground() {
        if (!foregroundStarted) {
            startForegroundWithNotification();
        }
    }

    private void startForegroundWithNotification() {
        Notification n = buildNotification();
        if (Build.VERSION.SDK_INT >= 29) {
            startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
        } else {
            startForeground(NOTIFICATION_ID, n);
        }
        foregroundStarted = true;
    }

    private void updateNotification() {
        if (!foregroundStarted) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.notify(NOTIFICATION_ID, buildNotification());
        }
    }

    private PendingIntent serviceAction(String action, int requestCode) {
        Intent intent = new Intent(this, PlaybackService.class);
        intent.setAction(action);
        return PendingIntent.getService(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private Notification buildNotification() {
        Intent launch = getPackageManager().getLaunchIntentForPackage(getPackageName());
        PendingIntent contentIntent = launch != null
            ? PendingIntent.getActivity(
                this, 0, launch, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)
            : null;
        boolean isPlaying = player != null && player.isPlaying();

        NotificationCompat.Builder builder = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_music)
            .setContentTitle(title)
            .setContentText(artist)
            .setContentIntent(contentIntent)
            .setOngoing(isPlaying)
            .setShowWhen(false)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)
            .setLargeIcon(fallbackArtwork);

        androidx.media.app.NotificationCompat.MediaStyle style =
            new androidx.media.app.NotificationCompat.MediaStyle()
                .setMediaSession(mediaSession == null ? null : mediaSession.getSessionToken())
                .setShowActionsInCompactView(0, 1, 2);
        builder.setStyle(style);

        builder.addAction(new NotificationCompat.Action(
            R.drawable.ic_stat_prev, "上一首", serviceAction(ACTION_PREV, 11)));
        if (isPlaying) {
            builder.addAction(new NotificationCompat.Action(
                R.drawable.ic_stat_pause, "暂停", serviceAction(ACTION_PAUSE, 12)));
        } else {
            builder.addAction(new NotificationCompat.Action(
                R.drawable.ic_stat_play, "播放", serviceAction(ACTION_PLAY, 13)));
        }
        builder.addAction(new NotificationCompat.Action(
            R.drawable.ic_stat_next, "下一首", serviceAction(ACTION_NEXT, 14)));
        return builder.build();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "播放控制", NotificationManager.IMPORTANCE_LOW);
            channel.setDescription("音乐播放状态与控制");
            channel.setShowBadge(false);
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.createNotificationChannel(channel);
        }
    }

    private void stopPlaybackAndSelf() {
        handler.removeCallbacks(progressTick);
        if (player != null) {
            player.stop();
        }
        AudioBridge.updateState(false, 0L, 0L);
        foregroundStarted = false;
        stopForeground(true);
        stopSelf();
        AudioBridge.notifyRust("state");
    }

    @Override
    public void onIsPlayingChanged(boolean isPlaying) {
        syncState();
        updateNotification();
        AudioBridge.notifyRust("state");
    }

    @Override
    public void onPlaybackStateChanged(int playbackState) {
        if (playbackState == Player.STATE_READY) {
            syncState();
            updateMetadata();
            updateNotification();
            AudioBridge.notifyRust("state");
        } else if (playbackState == Player.STATE_ENDED) {
            long duration = currentDuration();
            AudioBridge.updateState(false, duration, duration);
            updatePlaybackState();
            updateNotification();
            AudioBridge.notifyRust("state");
        } else if (playbackState == Player.STATE_BUFFERING) {
            syncState();
            AudioBridge.notifyRust("state");
        }
    }

    @Override
    public void onPlayerError(PlaybackException error) {
        Log.e(TAG, "ExoPlayer error", error);
        AudioBridge.updateState(false, player == null ? 0L : Math.max(0L, player.getCurrentPosition()), currentDuration());
        updatePlaybackState();
        updateNotification();
        String detail = error.getErrorCodeName();
        if (error.getMessage() != null && !error.getMessage().isEmpty()) {
            detail = detail + " " + error.getMessage();
        }
        if (detail.length() > 160) detail = detail.substring(0, 160);
        AudioBridge.notifyRust("error:" + detail);
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(progressTick);
        if (player != null) {
            player.release();
            player = null;
        }
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
            mediaSession = null;
        }
        super.onDestroy();
    }
}
