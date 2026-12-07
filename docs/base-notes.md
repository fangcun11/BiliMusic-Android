# BiliMusicX 基座说明（fork 自 Van-Echo/BiliMusic-Android v1.0.9）

## 上游

- 仓库：https://github.com/Van-Echo/BiliMusic-Android
- 基线：tag `v1.0.9`，commit `205f0b5939a9a834ffae294f1a839a50cf7f3926`
- 原始项目：HanversionOvO/BiliMusic（README 后半保留原文）
- 许可证：上游仓库没有 LICENSE 文件，按“保留原仓库全部版权声明、不公开分发”使用

## 本地与远端

- 工作树：`/home/user/Doubao/chats/38455881115475970/BiliMusicX-React`
- 分支：`bili/main`（基于 v1.0.9）
- `origin`：https://github.com/fangcun11/BiliMusic-Android.git（fork）
- `upstream`：https://github.com/Van-Echo/BiliMusic-Android.git

## 技术栈

- React 19 + TypeScript + Vite 6 + Tailwind 4
- Android：Capacitor 8（`android/`，package `com.hanversion.bilimusic`，minSdk 24 / target 36）
- 桌面：Electron 36（`electron/`）
- 代码量：前端约 10.7k 行（src），Android Java 约 1.1k 行
- Android 音频/网络关键实现：`MainActivity.java` 的 WebView 代理（Referer/Origin/Cookie/Range）、`MediaPlaybackService.java`（前台播放 + MediaSession）、`DownloadsPlugin.java`、`WebdavPlugin.java`

## 云主机构建（已验证）

```bash
# 依赖
npm ci
npm run build            # 产出 dist/（web）+ dist-electron/
npx cap sync android     # 拷贝 dist 到 android/app/src/main/assets/public

# Android
export JAVA_HOME=/home/user/toolchain/tc/jdk21
export ANDROID_HOME=/home/user/android-sdk
cd android
./gradlew assembleDebug
```

产物：`android/app/build/outputs/apk/debug/app-debug.apk`（约 6 MB，无 native so）

### 本机环境坑

- 出网有 TLS 中间代理，Java 默认信任库不认。需加：
  `-Djavax.net.ssl.trustStore=/etc/ssl/certs/java/cacerts -Djavax.net.ssl.trustStorePassword=changeit`
- `sdkmanager` 拉不到 Google 仓库，SDK 组件用 `dl.google.com/android/repository/*.zip` 手工装：
  - `platform-36_r02.zip` → `platforms/android-36`
  - `build-tools_r36_linux.zip` → `build-tools/36.0.0`
  - `build-tools_r35_linux.zip` → `build-tools/35.0.0`（AGP 默认要求）
  - 许可文件写在 `$ANDROID_HOME/licenses/android-sdk-license`

## 与产品要求的差距（首轮盘点）

已有：
- 搜索（WBI 签名）、UP 主投稿、推荐流、音乐排行/新歌
- 播放（dash 音频选流）、分 P 合集连续进度、后台播放 + 系统媒体卡片
- 下载/离线、WebDAV 同步、歌单、最近播放（本地）、喜欢（本地）
- 扫码登录（QRCode 渲染 + 轮询）
- 登录态持久化：`BiliCookieStore` 把 SESSDATA / bili_jct 等存 SharedPreferences，启动时回灌 CookieManager，请求时显式带 Cookie 头；前端检查登录失败会重试 3 次

缺口：
- B 站收藏夹：已接只读播放（`/x/v3/fav/folder/created/list-all` + `/x/v3/fav/resource/list`），入口在「设置（我的）→ 我的收藏夹」；收藏/取消收藏等写操作未做
- B 站历史：未接，`最近` 只读本地 localStorage
- 歌词：只走第三方（oiapi.net QQ 词），没有 B 站字幕轨优先
- 均衡器：无音频 EQ（只有播放中的跳动图标）
- 品牌：仍是 BiliMusic / com.hanversion.bilimusic / 上游图标
