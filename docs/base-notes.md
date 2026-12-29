# BiliMusic Android · 古早点阵 LED MP3 说明

## 定位

- 仓库：`/home/user/Doubao/chats/38455881115475970/BiliMusicX-React`
- 分支：`feat/led-mp3-ui`（基于 `feat/apple-ui`，旧的 React / Electron / HarmonyOS 页面已移除）
- Android 壳：Capacitor 8，包名 `com.hanversion.bilimusic`，版本 `2.5.0`（versionCode `20500`），minSdk 24 / target 36
- Web 前端：原生 ES Module + Vite 8，声明式 UI 由本仓库 `src/ui/` 实现；2.4.0 起改用 `SmoothCanvas` 高 DPI 平滑 Canvas 2D；2.5.0 起按 Smartisan OS 7/8 现代轻拟物风重做（逻辑分辨率仍为 256×512 / 544 / 576）
- 上游：`https://github.com/Van-Echo/BiliMusic-Android`（fork：`origin https://github.com/fangcun11/BiliMusic-Android.git`）

## 数据流

### 浏览器 / 开发预览

`src/main.js → createMp3App → src/bili/client.js → fetch('/api/bili/*') → server/biliApi.mjs`
Vite dev/preview 通过 `createBiliMiddleware()` 挂载接口，包含榜单、WBI 搜索、playurl 解析、音频 Range 代理、字幕歌词。

### Android Capacitor

`Capacitor.isNativePlatform() === true` 时，`src/bili/client.js` 切换到 `src/bili/native.js`：

- JSON 接口：`CapacitorHttp.get`（`MediaBridge.getBiliCookie()` 取登录 Cookie，Referer / Origin 手动带），带 1 次重试与超时；
- WBI 签名：纯 JS MD5 + 固定置换表，`w_rid = md5(query + mixinKey)`；
- 音频：`resolveTrack()` 返回的 DASH 音频流 URL 直接作为 `<audio src>`，由 `MainActivity.BiliProxyWebViewClient` 拦截并补 Referer / Origin / Cookie，支持 Range 206；
- 字幕：`/x/player/v2` 或 `/x/player/wbi/v2` 取字幕列表，再通过 `CapacitorHttp` 取 `*.hdslb.com` 字幕 JSON。

## 界面版本说明

- 2.5.0 按 Smartisan OS 7/8 现代轻拟物风重做：冷白浅灰“知微光照”背景、白色毛玻璃圆角卡片、Smartisan 蓝主磁贴与暖黄音乐/收藏夹磁贴、黑胶唱片 + 银色唱臂、蓝色细进度条；全部页面（首页、播放器、列表、搜索、登录、账号、收藏夹、设置与声场均衡）统一为同一套冷白蓝灰视觉，去除 2.4.0 被否决的皮革/胡桃木/纸张拟物纹理。
- 渲染管线用高 DPI 平滑 Canvas 2D（`src/ui/SmoothCanvas.js`、`font.js`、`draw.js`、`paint.js`、`smartIcons.js`），保留声明式组件树、布局、触摸命中与滚动逻辑。
- 设置页已移除点阵 LED 专属项（灯珠泛光、盖板玻璃、亮度、余辉），保留界面刷新率、屏幕比例、声场均衡、自动缓存与歌词诊断。

## 原生能力保留情况

- `MainActivity`：WebView 代理（`api.bilibili.com`、`*.hdslb.com`、`*.bilivideo.*`、`*.akamized.net`、`*.biliapi.net`、`*.szbdyd.com`、`*.nexitech.cn`）、edge-to-edge、Cookie 持久化。
- `MediaBridge` / `MediaPlaybackService`：`src/mp3/app.js` 通过 `src/native/mediaBridge.js` 同步曲目、播放态、进度、时长，监听 `bilimusic:media-command`、`bilimusic:media-seek`。
- `AutoCachePlugin`：`MainActivity` 注册 `AutoCachePlugin.class`；`src/bili/autoCache.js`、`src/mp3/app.js` 已按原系统玩法接入设置开关、上限档位、缓存优先播放、边听边存、超限淘汰、已用缓存查看与清除。
- 声场均衡：`src/mp3/audioFx.js` 为 LED 版重写链路（`MediaElementSource → 前置余量 → 10 段 peaking EQ → 自动响度均衡 → 音量增强 → 限幅器 → 输出`）；设置页提供子面板，含音效开关、7 个均衡预设、自动响度均衡、0–10 dB 音量增强和恢复默认。`AudioContext` 仅在开启音效时创建；开启后即使关闭音效，链路仍经过 Web Audio，播放期间与回到前台时持续 `resume()` 防止 WebView 挂起导致无声。
- `DownloadsPlugin` / `WebdavPlugin`：仍在 `MainActivity` 注册，但当前界面暂未使用。

## 构建

```bash
npm install
npm test
npm run android:sync
export JAVA_HOME=/home/user/toolchain/tc/jdk21
export ANDROID_HOME=/home/user/android-sdk
cd android && ./gradlew assembleDebug
```

- 产物：`android/app/build/outputs/apk/debug/app-debug.apk`
- 本机无 Android 设备/模拟器，只能在云主机构建 APK、用浏览器验证 Web 前端。
- 静态资源已随 `cap sync android` 拷入 `android/app/src/main/assets/public/`；若未来修改前端需重新执行 `npm run android:sync`。