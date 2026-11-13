package com.hanversion.bilimusic;

import static org.junit.Assert.*;

import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.webkit.WebView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONObject;
import org.json.JSONTokener;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** 真正的 Android WebView、B 站 API/CDN 和触屏输入；不替换接口或音频文件。 */
@RunWith(AndroidJUnit4.class)
public class PlaybackRegressionTest {
    private ActivityScenario<MainActivity> activity;

    private String js(String script) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> value = new AtomicReference<>();
        activity.onActivity(app -> app.getBridge().getWebView().evaluateJavascript(script, result -> {
            value.set(result);
            done.countDown();
        }));
        assertTrue("WebView evaluation timed out", done.await(8, TimeUnit.SECONDS));
        return value.get();
    }

    private JSONObject state() throws Exception {
        String raw = js("JSON.stringify((()=>{const a=window.__bilimusicAudio;const s=JSON.parse(localStorage.getItem('bilimusic_player_state')||'{}');"
            + "return {exists:!!a,ready:a?.readyState,network:a?.networkState,time:a?.currentTime,duration:a?.duration,paused:a?.paused,seeking:a?.seeking,"
            + "error:a?.error?.code||0,errorMessage:a?.error?.message,progress:s.progress,total:s.duration,playing:s.wasPlaying,"
            + "host:a?.src?new URL(a.src).host:'',seekable:a?Array.from({length:a.seekable.length},(_,i)=>[a.seekable.start(i),a.seekable.end(i)]):[],events:window.__pointerEvents||[]};})())");
        return new JSONObject((String) new JSONTokener(raw).nextValue());
    }

    private void prepare(String bvid, int duration) throws Exception {
        prepare(bvid, duration, 0);
    }

    private void prepare(String bvid, int duration, double progress) throws Exception {
        activity = ActivityScenario.launch(MainActivity.class);
        long mountedDeadline = SystemClock.elapsedRealtime() + 25000;
        while (!"true".equals(js("Boolean(document.getElementById('root')?.childElementCount)"))) {
            assertTrue("Renderer did not mount", SystemClock.elapsedRealtime() < mountedDeadline);
            SystemClock.sleep(100);
        }
        JSONObject track = new JSONObject().put("id", bvid).put("bvid", bvid)
            .put("title", "Android playback regression").put("artist", "BiliMusic")
            .put("duration", duration).put("coverUrl", "").put("isLiked", false);
        JSONObject player = new JSONObject().put("currentTrack", track).put("queue", new org.json.JSONArray().put(track))
            .put("progress", progress).put("duration", duration).put("wasPlaying", true).put("currentIndex", 0);
        String seed = "localStorage.setItem('bilimusic_player_state'," + JSONObject.quote(player.toString()) + ");"
            + "localStorage.setItem('bilimusic_settings',JSON.stringify({showLyrics:false,autoPlay:false}));";
        // 页面还在播放时会持续保存进度，在 pagehide 最后写入种子，避免旧状态覆盖测试曲目。
        activity.onActivity(app -> app.getBridge().getWebView().evaluateJavascript(
            "window.addEventListener('pagehide',()=>{" + seed + "},{once:true});window.__regressionReloadPending=true;location.reload()", null));
        SystemClock.sleep(500);
        long reloadDeadline = SystemClock.elapsedRealtime() + 20000;
        while ("true".equals(js("Boolean(window.__regressionReloadPending)"))) {
            assertTrue("WebView did not reload", SystemClock.elapsedRealtime() < reloadDeadline);
            SystemClock.sleep(100);
        }
        waitPlaying(0, false);
        assertEquals("Test track was not restored", bvid,
            new JSONObject((String) new JSONTokener(js("localStorage.getItem('bilimusic_player_state')")).nextValue()).getJSONObject("currentTrack").getString("bvid"));
        js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.includes('Android playback regression'))?.click();true");
        // 详情页弹入动画及封面解析会改变滑条位置，待布局稳定后注入触摸。
        SystemClock.sleep(1500);
    }

    private JSONObject waitPlaying(double target, boolean afterSeek) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 45000;
        JSONObject last = new JSONObject();
        while (SystemClock.elapsedRealtime() < deadline) {
            last = state();
            assertEquals("Audio decoding/network failed: " + last, 0, last.optInt("error"));
            if (last.optBoolean("exists") && !last.optBoolean("paused", true)
                && !last.optBoolean("seeking", true) && last.optDouble("time", 0) > 0.3
                && (!afterSeek || Math.abs(last.optDouble("progress", -100) - target) < 8)) return last;
            SystemClock.sleep(200);
        }
        fail("Playback did not reach target " + target + ": " + last);
        return last;
    }

    private void drag(double targetFraction) throws Exception {
        String raw = js("JSON.stringify((()=>{const s=document.querySelector('.now-playing-progress [role=slider]');"
            + "window.__pointerEvents=[];for(const t of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'])"
            + "s.addEventListener(t,e=>window.__pointerEvents.push({type:e.type,button:e.button,pointerType:e.pointerType,x:e.clientX}),true);"
            + "const r=s.getBoundingClientRect();return {x:r.left,y:r.top+r.height/2,width:r.width,viewport:document.documentElement.getBoundingClientRect().width};})())");
        JSONObject bounds = new JSONObject((String) new JSONTokener(raw).nextValue());
        final float[] screen = new float[4];
        activity.onActivity(app -> {
            WebView web = app.getBridge().getWebView();
            int[] origin = new int[2];
            web.getLocationOnScreen(origin);
            float scale = (float) (web.getWidth() / bounds.optDouble("viewport"));
            screen[0] = origin[0] + (float) (bounds.optDouble("x") + bounds.optDouble("width") * 0.15) * scale;
            screen[1] = origin[0] + (float) (bounds.optDouble("x") + bounds.optDouble("width") * targetFraction) * scale;
            screen[2] = origin[1] + (float) bounds.optDouble("y") * scale;
        });
        long down = SystemClock.uptimeMillis();
        inject(down, MotionEvent.ACTION_DOWN, screen[0], screen[2]);
        for (int i = 1; i <= 12; i++) {
            SystemClock.sleep(40);
            inject(down, MotionEvent.ACTION_MOVE, screen[0] + (screen[1] - screen[0]) * i / 12, screen[2]);
        }
        inject(down, MotionEvent.ACTION_UP, screen[1], screen[2]);
        assertTrue("Touch did not hit slider: " + bounds + " screen=" + java.util.Arrays.toString(screen),
            "true".equals(js("Boolean(window.__pointerEvents?.some(e=>e.type==='pointerup'))")));
    }

    private void inject(long down, int action, float x, float y) {
        MotionEvent event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, 0);
        event.setSource(InputDevice.SOURCE_TOUCHSCREEN);
        try {
            assertTrue(InstrumentationRegistry.getInstrumentation().getUiAutomation().injectInputEvent(event, true));
        } finally {
            event.recycle();
        }
    }

    @Test public void realCollectionLoadsAndTouchDragReachesMiddlePart() throws Exception {
        try {
            prepare("BV1q4FTeBEMj", 25142);
            drag(0.5);
            JSONObject reached = waitPlaying(12571, true);
            assertTrue("Expected P48 at about 2:01: " + reached, Math.abs(reached.optDouble("time") - 121) < 8);
            double before = reached.optDouble("time");
            SystemClock.sleep(1500);
            assertTrue("Seek did not continue playback: " + state(), state().optDouble("time") > before + 0.7);
        } finally {
            if (activity != null) activity.close();
        }
    }

    @Test public void realShortAudioStillSeeksUsingTouch() throws Exception {
        try {
            prepare("BV1GJ411x7h7", 213);
            double duration = state().getDouble("total");
            drag(0.5);
            JSONObject reached = waitPlaying(duration / 2, true);
            assertTrue("Short audio did not seek: " + reached, Math.abs(reached.optDouble("time") - duration / 2) < 8);
        } finally {
            if (activity != null) activity.close();
        }
    }

    @Test public void collectionRestoresDirectlyIntoMiddlePart() throws Exception {
        try {
            prepare("BV1q4FTeBEMj", 25142, 12571);
            JSONObject reached = waitPlaying(12571, true);
            assertTrue("Restored P48 did not load: " + reached,
                Math.abs(reached.optDouble("time") - 121) < 8);
        } finally {
            if (activity != null) activity.close();
        }
    }
}
