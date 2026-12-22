# BiliMusic Android · 古早点阵 LED MP3

BiliMusic 的 Android 版已整体切换为**古早点阵 LED MP3** 界面（2D 虚拟 LED 屏，无 3D）。
旧 React 页面、Electron / HarmonyOS 包装层已移除，仓库现在只保留这套 Capacitor Android 应用与配套 Web 开发预览。

## 界面与能力

- 虚拟屏：复用 `led-physical-screen` 1.0.1 的 2D 盖板模式（`coverMode: '2d'`），按手机屏幕比例自动选择 256×512 / 256×544 / 256×576（也可在显示设置里手动切换，或 `?res=` 强制指定），像素 UI 画布固定 240×480 居中，带点阵字体、泛光、玻璃、余辉与亮度设置。
- 五个页面：播放页 / 首页 / 播放列表 / 搜索 / 显示设置浮层；触摸、拖拽进度、列表惯性滚动、输入法搜索。
- 音乐源：B 站音乐区榜单（30 首）、WBI 签名搜索、playurl 音质选择（64K / 132K / 192K，自动回退 MP4）、B 站 CC / AI 中文字幕歌词。
- 本地持久化：收藏、播放模式、音质偏好、刷新帧率、虚拟屏比例、LED 硬件设置、上次曲目与进度（`localStorage`）。
- Android 原生：
  - `CapacitorHttp` 直连 B 站 JSON 接口（带 Cookie / Referer / Origin），无需 Node 服务；
  - `MainActivity.WebResourceResponse` 代理 B 站音频流与字幕，支持 Range 206 seek；
  - `MediaPlaybackService` 前台播放通知 / 锁屏媒体控制与通知栏命令回传；
  - edge-to-edge 安全区、系统栏浅色图标、Android 返回键（关浮层 → 回首页 → 退后台）、系统媒体通知权限。

## 目录

```
index.html                 页面壳（#stage 安全区 → #stage-inner → #screen）
src/main.js                启动、像素字体、虚拟屏布局、系统栏/返回键
src/mp3/app.js             古早 MP3 状态机、页面绘制、音频播放
src/ui/                    PixelUI 与点阵绘制组件
src/bili/client.js         Web(Node 中间件) / Android 原生双通道 API 客户端
src/bili/native.js         Android 直连实现（WBI 签名、榜单、搜索、playurl、字幕）
src/native/mediaBridge.js  Android 通知栏 / 锁屏媒体控制桥
src/state/persist.js       本地偏好与播放进度持久化
server/biliApi.mjs         开发/预览环境的 Vite 中间件（WBI、音频 Range 代理）
vendor/                    led-physical-screen 1.0.1 打包产物
android/                   Capacitor Android 工程（com.hanversion.bilimusic）
```

## 开发与构建

```bash
npm install
npm run dev              # 浏览器开发预览（http://localhost:5173，Vite 内置 B 站接口中间件）
npm test                 # Vitest 单元测试
npm run android:sync     # vite build + cap sync android
npm run android:debug    # 产出 android/app/build/outputs/apk/debug/app-debug.apk
```

云主机已验证构建环境：

```bash
export JAVA_HOME=/home/user/toolchain/tc/jdk21
export ANDROID_HOME=/home/user/android-sdk
cd android && ./gradlew assembleDebug
```

> 出网有 TLS 中间代理时，Gradle 需加 `-Djavax.net.ssl.trustStore=/etc/ssl/certs/java/cacerts -Djavax.net.ssl.trustStorePassword=changeit`。
> 当前仓库不包含登录/下载/歌单等旧页面；Android 原生层的 Downloads / AutoCache / Webdav 插件暂未在新界面暴露入口。

## 许可证说明

上游仓库 `Van-Echo/BiliMusic-Android` 没有 LICENSE 文件；沿用原约定「保留原仓库全部版权声明、不公开分发」。