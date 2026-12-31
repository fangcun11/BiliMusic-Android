# BiliMusic Android · 锤子 Smartisan OS 风 MP3

BiliMusic 的 Android 版已切换为**锤子 Smartisan OS 7/8 现代轻拟物风**界面（冷白浅灰底、白色毛玻璃圆角卡片、Smartisan 蓝与暖黄磁贴、黑胶唱片 + 银色唱臂，高 DPI 平滑 Canvas 2D 渲染）。
旧 React 页面、Electron / HarmonyOS 包装层已移除，仓库只保留这套 Capacitor Android 应用与配套 Web 开发预览。

> **Rust + egui 重写工作区**：已新增 [`rust/`](rust/README.md)，采用默认 egui 工具风，当前包含可编译的 `bilimusic-core` 与桌面预览骨架（搜索结果、同视频字幕歌词、扫码登录、收藏夹、自动缓存、声场均衡纯逻辑）；Web/Capacitor 2.5.0 暂作为功能对照基线保留。

## 界面与能力

- 视觉风格：冷灰白“知微光照”渐变背景、白色毛玻璃圆角磁贴、亮蓝主磁贴 / 暖黄音乐与收藏夹磁贴、银白机身、黑胶唱片与金属唱臂、蓝色细进度条；高 DPI 平滑抗锯齿文字（Inter + 系统中文字体），不再使用木纹/皮革/纸张纹理。
- 逻辑分辨率：沿用 256×512 / 256×544 / 256×576 三档（按手机屏幕比例自动选择，也可在设置里手动切换，或 `?res=` 强制指定）；渲染由 `SmoothCanvas` 按宿主尺寸和 DPR 等比放大绘制。
- 声明式 UI：`RootCanvas` 直接铺满当前逻辑分辨率，`Column / Row / Stack / Center / Grid / ScrollView / Pressable / Text / Icon / Custom` 等纯函数组件返回普通对象树 → 整数像素布局引擎 → 平滑 Canvas 2D 绘制；响应式布局随分辨率伸缩，不做整体缩放。
- 页面：播放页（白底黑胶 + 毛玻璃歌词卡） / 首页（蓝 / 黄 / 白玻璃磁贴九宫格） / 播放列表 / 搜索 / 扫码登录 / 我的账号 / B站收藏夹（文件夹与歌曲） / 设置与声场均衡浮层；触摸、拖拽进度、列表惯性滚动、输入法搜索。
- 音乐源：B 站音乐区榜单（30 首）、WBI 签名搜索、playurl 音质选择（64K / 132K / 192K，自动回退 MP4）、B 站 CC / AI 中文字幕歌词。
- 账号与收藏夹：首页账号块显示 B 站头像与用户名（未登录点击进入扫码登录页）；收藏夹块未登录引导登录，已登录后按「收藏夹文件夹 → 收藏夹歌曲」逐级浏览并播放；账号页支持退出登录。
- 本地持久化：收藏、播放模式、音质偏好、刷新帧率、屏幕比例、自动缓存上限、声场均衡参数、上次曲目与进度（`localStorage`，`bilimusic.prefs.v2`）；B 站登录 Cookie 在 Android 原生层持久化。
- Android 原生：
  - `CapacitorHttp` 直连 B 站 JSON 接口（带 Cookie / Referer / Origin），无需 Node 服务；
  - `MainActivity.WebResourceResponse` 代理 B 站音频流、字幕、头像与扫码登录请求，支持 Range 206 seek 并同步登录 Cookie；
  - `BiliCookieStore` 持久化 `SESSDATA / bili_jct` 等登录 Cookie，退出登录时清空 CookieManager；
  - `MediaPlaybackService` 前台播放通知 / 锁屏媒体控制与通知栏命令回传；
  - `AutoCachePlugin` 自动缓存：默认关闭，上限 300 MB / 1 GB / 2 GB，缓存优先播放、边听边存、超出上限按最近播放时间淘汰；
  - edge-to-edge 安全区、系统栏浅色图标、Android 返回键（关浮层 → 回首页 → 退后台）、系统媒体通知权限。

## 目录

```
index.html                 页面壳（#stage 安全区 → #stage-inner → #screen）
src/main.js                启动、Inter 字体、平滑画布布局、系统栏/返回键
src/mp3/app.js             状态机、声明式页面视图、音频播放
src/mp3/audioFx.js         声场均衡：10 段 EQ、自动响度均衡、音量增强、限幅器
src/ui/components.js       声明式组件：RootCanvas / Column / Row / Stack / Grid / ScrollView / Pressable / Text / Icon ...
src/ui/layout.js           整数像素布局引擎（flex、层叠、网格、滚动裁剪）
src/ui/paint.js            布局树 → 平滑 Canvas 2D 绘制（卡片、高光、文字、图标、命中区）
src/ui/PixelUI.js          根画布运行时：节流重绘、高 DPI 缩放、触摸/拖拽/滚轮、隐藏输入框
src/ui/SmoothCanvas.js     高 DPI 平滑 2D 画布（兼容 VirtualCanvas 接口）
src/ui/font.js             平滑字体测量与绘制（Inter + 系统中文字体）
src/ui/draw.js             圆角、渐变、冷白光照与程序化纹理工具
src/ui/smartIcons.js       平滑矢量图标
src/ui/hooks.js            轻量 hooks：useRef / useState / useMemo / useCallback / withHookScope
src/bili/client.js         Web(Node 中间件) / Android 原生双通道 API 客户端
src/bili/native.js         Android 直连实现（WBI 签名、榜单、搜索、playurl、字幕）
src/native/mediaBridge.js  Android 通知栏 / 锁屏媒体控制桥
src/state/persist.js       本地偏好与播放进度持久化
server/biliApi.mjs         开发/预览环境的 Vite 中间件（WBI、音频 Range 代理、扫码登录/收藏夹/头像代理）
android/                   Capacitor Android 工程（com.hanversion.bilimusic）
```

## 声明式 UI 框架

页面只描述"给定屏幕尺寸下应该长什么样"，不直接算固定坐标：

```js
import { RootCanvas, Column, Row, Text, Pressable } from './ui/index.js';

const view = (ui, now) => RootCanvas({
  background: { top: '#f7f8fb', mid: '#eef1f6', bot: '#e3e8f0' },
  children: [Column({
    w: 'fill', h: 'fill', padding: 10, gap: 8,
    children: [
      Text({ text: '标题', size: 20, weight: 700, color: '#20242b' }),
      Row({ flex: 1, w: 'fill', gap: 8, children: [
        Pressable({
          id: 'account', flex: 2, r: 16, fill: '#5d7cf6', fill2: '#3c5dde', onTap: () => {},
          children: [Text({ text: '未登录', color: '#ffffff' })],
        }),
        Pressable({ flex: 1, r: 16, fill: '#ffffff', fill2: '#f0f3f8', onTap: () => {}, children: [Text({ text: '搜索' })] }),
      ] }),
    ],
  })],
});
pixelUi.mount({ update, view });
```

- 根画布 `RootCanvas` 的宽高等于逻辑分辨率（256×512 / 256×544 / 256×576）；`SmoothCanvas` 负责按宿主 CSS 尺寸与设备像素比等比适配，保证高分屏文字与圆角清晰。
- 布局属性：`w / h`（数字或 `'fill'`）、`flex`、`gap`、`padding`、`align`、`justify`；`Stack` 子项支持 `x / y / right / bottom / alignX / alignY / dx / dy`。
- `Pressable` 的 `onDown / onDrag / onUp / onTap / onWheel` 拿到组件局部 `x/y` 与 `rootX/rootY`；`children: ({ pressed }) => ...` 可声明按压态；`ime: true` 的节点会自动把隐藏输入框定位到该矩形。
- `ScrollView` 负责裁剪、偏移与滚动条；列表行点击用视口局部 y + 偏移换算行号。
- 平滑渲染模式按脏标记与 30/60 帧节流重绘，跳过旧 LED 的像素溶解转场；`smooth` 画布标记同时控制设置里只提供 30/60 帧。
- 轻量 hooks（`src/ui/hooks.js`）：`useRef / useState / useMemo / useCallback / withHookScope`。状态按调用顺序缓存在 `PixelUI` 的槽位里；`useState` 的 setter 修改值后自动 `invalidate()`，`useRef().current` 修改不触发重绘。

> hooks 只能在 `view()` 执行期间、按固定顺序调用；不要放进条件分支、循环或 `Pressable` / `Custom` 回调里。`PixelUI.mount()` 会重置槽位，切换分辨率不会重置。

三档逻辑分辨率下的首页效果（行高按剩余空间弹性分配）：

| 256×512 | 256×544 | 256×576 |
| --- | --- | --- |
| ![256×512 首页](docs/smartisan/res-256x512-home.webp) | ![256×544 首页](docs/smartisan/smart-home.webp) | ![256×576 首页](docs/smartisan/res-256x576-home.webp) |

## 功能细节

- 首页磁贴：账号（亮蓝渐变毛玻璃 + 银白头像环）、搜索（白玻璃 + 蓝色放大镜）、收藏夹（暖黄渐变 + 深棕星）、播放列表（浅蓝毛玻璃 + 蓝色列表图标）、播放模式与音质（白玻璃）；底部为暖黄「正在播放」音乐组件（黑胶、标题/歌手、白玻璃喜欢按钮、上一首/蓝色主播放/下一首）。
- 播放页：冷白背景 + 顶部斜向“知微光照”光带；上半部黑胶唱片（炭黑盘面、冷白反光、银白标签）配银色唱臂，标题行白玻璃喜欢按钮、黑字标题/灰歌手/AB；中部白色半透明毛玻璃歌词卡（当前句 Smartisan 蓝粗体，上下句浅灰）；细进度条 + 纯白圆形滑块；底部白玻璃圆钮与蓝色主播放钮。
- 歌词沿用 2.3.6 修复：取消 `is_lock` 过滤，综合 `ai-zh`、`aisubtitle.hdslb.com` 域名与 `lan_doc` 识别 B 站 AI 字幕并优先，补 `player/v2` 的 bvid/cid 归属校验；不再做内容不匹配后回退 QQ 歌词的降级。
- 登录沿用旧版 B 站 App 扫码登录：二维码展示在白色圆角卡上，手机扫码确认后自动轮询成功并刷新账号/收藏夹。
- 只用原系统已有玩法：账号信息、收藏夹文件夹与歌曲播放、退出登录；下载 / Webdav 插件仍未在界面暴露入口。
- 自动缓存沿用原系统玩法：默认关闭，设置里可开启；上限三档 300 MB / 1 GB / 2 GB；播放时优先使用已缓存音频，开启后边听边存，超出上限按最近播放时间淘汰最久未播放的条目；设置里可查看已用缓存并清除。
- 声场均衡为完整重写实现（`src/mp3/audioFx.js`）：默认关闭；设置页进入「声场均衡」子面板可开关、选择 7 个 10 段均衡预设、切换自动响度均衡、调节 0–10 dB 音量增强与恢复默认。自动响度均衡会在每首歌累计约 2 秒有效声音后给整首固定补偿（目标 -17 dBFS RMS，最大 ±8 dB），不追逐歌曲内部段落变化。
- 设置浮层为白色毛玻璃圆角面板：保留界面刷新率（30/60 帧）、屏幕比例（自动与三档）、声场均衡、自动缓存（上限/已用/清除）与歌词诊断；已移除点阵 LED 的灯珠泛光、盖板玻璃、屏幕亮度与余辉设置项。

| 首页 | 播放页 | 播放列表 |
| --- | --- | --- |
| ![首页](docs/smartisan/smart-home.webp) | ![播放页](docs/smartisan/canvas-player.webp) | ![播放列表](docs/smartisan/canvas-list.webp) |

| 搜索 | 设置 | 声场均衡 |
| --- | --- | --- |
| ![搜索](docs/smartisan/canvas-search.webp) | ![设置](docs/smartisan/canvas-settings.webp) | ![声场均衡](docs/smartisan/canvas-fx.webp) |

| 扫码登录 | 我的账号 | B站收藏夹 |
| --- | --- | --- |
| ![扫码登录](docs/smartisan/canvas-login.webp) | ![我的账号](docs/smartisan/canvas-account.webp) | ![B站收藏夹](docs/smartisan/canvas-favorites.webp) |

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

## 许可证说明

上游仓库 `Van-Echo/BiliMusic-Android` 没有 LICENSE 文件；沿用原约定「保留原仓库全部版权声明、不公开分发」。
