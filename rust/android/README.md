# Rust + egui Android 壳（Media3 音频桥）

这是 BiliMusic Rust 重写的 Android 原生壳，与桌面端共用同一套 `bilimusic-app`（egui）界面与 `bilimusic-core` 业务逻辑。

## 结构

- `crates/android`：`cdylib`，产物 `libmain.so`，入口 `android_main`（`android-activity` / `winit`）。
- `crates/app/src/android_bridge.rs`：Rust 通过 JNI 调用 Java `AudioBridge`，并接收 `nativeOnMediaCommand` 回调（上一首/下一首/错误/状态刷新）。
- `crates/app/src/android_audio.rs`：`AndroidPlayback`，实现与桌面 `MockPlayback` 相同的播放接口，实际由 Media3 `ExoPlayer` 驱动。
- `rust/android/app/src/main/java/com/hanversion/bilimusic/rust/`：
  - `MainActivity`：`NativeActivity` 壳，加载 `libmain.so`，初始化音频桥并隐藏系统栏。
  - `AudioBridge`：JNI 静态桥（`init/prepare/play/pause/seekTo/stop/positionMs/durationMs/isPlaying`）。
  - `PlaybackService`：前台 `mediaPlayback` 服务 + `Media3 ExoPlayer` + `MediaSessionCompat` + 通知栏/锁屏控制。
- 包名 `com.hanversion.bilimusic.rust`（独立于 WebView 版 2.5.0 的 `com.hanversion.bilimusic`），`minSdk 24`，`arm64-v8a`。

## 同步方式

Rust 界面线程的播放/进度查询直接走 JNI 读 `AudioBridge` 静态状态（位置由服务最近一次状态 + `elapsedRealtime` 外推）；通知栏/锁屏的上一首、下一首、错误通过 `nativeOnMediaCommand` 压入队列，由 egui 主循环在 `BiliMusicApp::ui` 中消费并触发重绘。

媒体请求使用 `DefaultHttpDataSource`，附带 B 站所需的 `Referer: https://www.bilibili.com/`、`Origin` 与自定义 UA，并透传当前账号的 Cookie 头。

## 构建

```bash
# 1) 编译 Rust 原生库并复制到 jniLibs/arm64-v8a/libmain.so
rust/build-rust-android.sh

# 2) 打 Debug APK（Gradle 会先执行 build-rust-android.sh，可加 -PskipRust 跳过）
cd rust/android
JAVA_HOME=<jdk21> ANDROID_HOME=<android-sdk> ./gradlew assembleDebug
# 产物：app/build/outputs/apk/debug/app-debug.apk
```

NDK 默认从 `ANDROID_NDK_HOME` / `ANDROID_NDK_ROOT` / `$ANDROID_HOME/ndk/*` / `$HOME/android-sdk/ndk/*` 查找，API 级别默认 24。

## 当前边界

- 已实现：Media3 ExoPlayer 真实音频播放、前台服务通知、通知栏/锁屏播放暂停、进度/时长读取、缓冲/播完状态、错误回传界面。
- 尚未接线：声场均衡/响度均衡的原生 DSP（设置项目前只在界面保存，不作用于 ExoPlayer）、自动缓存落盘、头像异步加载。
- 通知栏“上一首/下一首”依赖 Rust 界面主循环消费命令；应用在前台/存活时可用，进程被杀后服务不重建（`START_NOT_STICKY`）也不保留播放队列。需要后台切歌时后续应把队列下沉到 Media3 `MediaSessionService`。
