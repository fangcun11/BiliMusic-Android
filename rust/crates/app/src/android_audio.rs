//! Android 播放后端：通过 JNI 把音频交给 Media3 ExoPlayer 前台媒体服务，
//! 界面进度/播放状态直接从服务读取，不再使用桌面计时模拟。

use bilimusic_core::Track;

use crate::android_bridge as bridge;

#[derive(Debug, Default)]
pub struct AndroidPlayback {
    fallback_duration: f64,
}

impl AndroidPlayback {
    pub fn position(&self) -> f64 {
        (bridge::position_ms().max(0) as f64) / 1000.0
    }

    pub fn duration(&self) -> f64 {
        let ms = bridge::duration_ms();
        if ms > 0 {
            (ms as f64) / 1000.0
        } else {
            self.fallback_duration
        }
    }

    pub fn is_playing(&self) -> bool {
        bridge::is_playing()
    }

    pub fn reset(&mut self, duration: f64) {
        bridge::stop();
        self.fallback_duration = duration.max(0.0);
    }

    pub fn set_duration(&mut self, duration: f64) {
        self.fallback_duration = duration.max(0.0);
    }

    pub fn prepare(&mut self, track: &Track, url: &str, cookie: &str) {
        bridge::prepare(&track.title, &track.artist, &track.cover, url, cookie);
    }

    pub fn play(&mut self) {
        bridge::play();
    }

    pub fn pause(&mut self) {
        bridge::pause();
    }

    pub fn toggle(&mut self) {
        if bridge::is_playing() {
            bridge::pause();
        } else {
            bridge::play();
        }
    }

    pub fn seek(&mut self, pos: f64) {
        bridge::seek_to((pos.max(0.0) * 1000.0) as i64);
    }

    pub fn tick(&mut self) {}
}
