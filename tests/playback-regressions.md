# 播放回归检查

## 自动检查

```powershell
node --experimental-strip-types --test tests/playbackTimeline.test.ts
./android/gradlew.bat -p android :app:testDebugUnitTest
```

Android 真机或模拟器安装当前 debug 应用和 androidTest APK 后运行：

```powershell
adb shell am instrument -w -r -e class com.hanversion.bilimusic.PlaybackRegressionTest com.hanversion.bilimusic.test/androidx.test.runner.AndroidJUnitRunner
adb shell am instrument -w -r -e class com.hanversion.bilimusic.MediaArtworkTest com.hanversion.bilimusic.test/androidx.test.runner.AndroidJUnitRunner
```

`PlaybackRegressionTest` 使用真实 B 站 API、CDN 和触摸输入，会覆盖测试设备中应用保存的播放状态。调试包通过 Capacitor.DEBUG 暴露音频对象以读取解码和缓冲状态，发布包不暴露该对象。

## 真实音源验证（1.0.3）

- 合集 `BV1q4FTeBEMj`：100 P，总长 419:02。209:31 对应 P48 的 2:01，不能把 209:31 直接写给 P1 的音频元素。
- Android 14 模拟器：合集加载、触摸拖至中间并续播、从中间进度恢复播放、短音频 `BV1GJ411x7h7` 触摸拖动均通过。
- Windows Electron：暂停时拖至 209:31，实际音频位置 121 秒、合集位置 12571 秒；播放 P1 末尾后自动加载 P2，合集位置继续超过 228 秒。
- Android 封面：异步加载、缓存、丢弃旧曲目封面、真实 CDN 图片写入 MediaSession 和通知的大图通过。

## 两个独立问题

多 P 合集：每个 CID 都有独立音频源，播放器需要维护总时间到分 P 局部时间的映射，并在 `ended` 时衔接下一 P。

Android Range：`shouldInterceptRequest` 返回 CDN 的 206 响应体后，WebView 仍会对流执行 Range 起点的 `skip`。`RangeResponseInputStream` 确认 CDN 已完成的这一次跳过，避免重复丢弃数据；同时保留 200、suffix range 和 multi-range 响应原有行为。
