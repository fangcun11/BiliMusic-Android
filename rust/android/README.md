# Android 媒体桥（下一阶段）

本目录预留给 Rust + egui 的 Android 壳与 Kotlin 音频桥。当前阶段尚未接入 `cargo-ndk` / Gradle，以免在桌面验证前引入不可编译的占位工程。

下一阶段需要提供的 JNI 能力（保持原系统玩法，不新增功能）：

- `prepare(bvid, cid, url)`：将选中的 B 站音频流交给 Media3 `ExoPlayer`
- `play()` / `pause()` / `seekTo(ms)` / `stop()`
- `positionMs()` / `durationMs()` / `isPlaying()`
- `setCookieHeader(cookie)`：与 Rust 侧 Cookie 共享
- 前台服务与 `MediaSession`：通知栏/锁屏控制通过 `bilimusic:media-command` 回传
- 音频效果：Rust 侧 `audio_fx` 参数通过 JNI 下发给原生 DSP 或 `AudioEffect`

Web 端现有 2.5.0 的 `MediaPlaybackService`、`AutoCachePlugin` 与 `MainActivity` 代理仅作为行为参考，不直接复用 WebView 层。
