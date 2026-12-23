# BiliMusic Android · 古早点阵 LED MP3

BiliMusic 的 Android 版已整体切换为**古早点阵 LED MP3** 界面（2D 虚拟 LED 屏，无 3D）。
旧 React 页面、Electron / HarmonyOS 包装层已移除，仓库现在只保留这套 Capacitor Android 应用与配套 Web 开发预览。

## 界面与能力

- 虚拟屏：复用 `led-physical-screen` 1.0.1 的 2D 盖板模式（`coverMode: '2d'`），按手机屏幕比例自动选择 256×512 / 256×544 / 256×576（也可在显示设置里手动切换，或 `?res=` 强制指定），带点阵字体、泛光、玻璃、余辉与亮度设置。
- 声明式点阵 UI：`RootCanvas` 直接铺满当前虚拟屏分辨率，`Column / Row / Stack / Center / Grid / ScrollView / Pressable / Text / Icon / Custom` 等纯函数组件返回普通对象树 → 整数像素布局引擎 → 2D Canvas 绘制；响应式布局随分辨率伸缩，不做整体缩放。
- 页面：播放页 / 首页 / 播放列表 / 搜索 / 扫码登录 / 我的账号 / B站收藏夹（文件夹与歌曲）/ 显示设置浮层；触摸、拖拽进度、列表惯性滚动、输入法搜索。
- 音乐源：B 站音乐区榜单（30 首）、WBI 签名搜索、playurl 音质选择（64K / 132K / 192K，自动回退 MP4）、B 站 CC / AI 中文字幕歌词。
- 账号与收藏夹：首页账号块显示 B 站头像与用户名（未登录点击进入扫码登录页）；收藏夹块未登录引导登录，已登录后按「收藏夹文件夹 → 收藏夹歌曲」逐级浏览并播放；账号页支持退出登录。
- 本地持久化：收藏、播放模式、音质偏好、刷新帧率、虚拟屏比例、LED 硬件设置、上次曲目与进度（`localStorage`）；B 站登录 Cookie 在 Android 原生层持久化。
- Android 原生：
  - `CapacitorHttp` 直连 B 站 JSON 接口（带 Cookie / Referer / Origin），无需 Node 服务；
  - `MainActivity.WebResourceResponse` 代理 B 站音频流、字幕、头像与扫码登录请求，支持 Range 206 seek 并同步登录 Cookie；
  - `BiliCookieStore` 持久化 `SESSDATA / bili_jct` 等登录 Cookie，退出登录时清空 CookieManager；
  - `MediaPlaybackService` 前台播放通知 / 锁屏媒体控制与通知栏命令回传；
  - edge-to-edge 安全区、系统栏浅色图标、Android 返回键（关浮层 → 回首页 → 退后台）、系统媒体通知权限。

## 目录

```
index.html                 页面壳（#stage 安全区 → #stage-inner → #screen）
src/main.js                启动、像素字体、虚拟屏布局、系统栏/返回键
src/mp3/app.js             古早 MP3 状态机、声明式页面视图、音频播放
src/ui/components.js       声明式组件：RootCanvas / Column / Row / Stack / Grid / ScrollView / Pressable / Text / Icon ...
src/ui/layout.js           整数像素布局引擎（flex、层叠、网格、滚动裁剪）
src/ui/paint.js            布局树 → 2D Canvas 绘制，同时收集命中区与 IME 矩形
src/ui/PixelUI.js          根画布运行时：节流重绘、Bayer 转场、触摸/拖拽/滚轮、隐藏输入框
src/ui/hooks.js            轻量 hooks：useRef / useState / useMemo / useCallback / withHookScope
src/ui/draw.js / font.js / icons.js  点阵字体、图标与低层绘制原语
src/bili/client.js         Web(Node 中间件) / Android 原生双通道 API 客户端
src/bili/native.js         Android 直连实现（WBI 签名、榜单、搜索、playurl、字幕）
src/native/mediaBridge.js  Android 通知栏 / 锁屏媒体控制桥
src/state/persist.js       本地偏好与播放进度持久化
server/biliApi.mjs         开发/预览环境的 Vite 中间件（WBI、音频 Range 代理、扫码登录/收藏夹/头像代理）
vendor/                    led-physical-screen 1.0.1 打包产物
android/                   Capacitor Android 工程（com.hanversion.bilimusic）
```

## 声明式 UI 框架

页面只描述"给定屏幕尺寸下应该长什么样"，不直接算固定坐标：

```js
import { RootCanvas, Column, Row, Text, Pressable } from './ui/index.js';

const view = (ui, now) => RootCanvas({
  background: { top: '#1d2a52', mid: '#101a2e', bot: '#070b16' },
  children: [Column({
    w: 'fill', h: 'fill', padding: 8, gap: 6,
    children: [
      Text({ text: '标题', size: 24, color: '#fff', shadow: '#0a2f9e' }),
      Row({ flex: 1, w: 'fill', gap: 6, children: [
        Pressable({ flex: 2, r: 10, fill: '#ff5582', onTap: () => {}, children: [Text({ text: '音乐' })] }),
        Pressable({ flex: 1, r: 10, fill: '#cbe8ff', onTap: () => {}, children: [Text({ text: '搜索' })] }),
      ] }),
    ],
  })],
});
pixelUi.mount({ update, view });
```

- 根画布 `RootCanvas` 的宽高等于虚拟屏逻辑分辨率（256×512 / 256×544 / 256×576），切分辨率时布局自动重算，不需要 `ox/oy` 偏移或整体缩放。
- 布局属性：`w / h`（数字或 `'fill'`）、`flex`、`gap`、`padding`、`align`、`justify`；`Stack` 子项支持 `x / y / right / bottom / alignX / alignY / dx / dy`。
- `Pressable` 的 `onDown / onDrag / onUp / onTap / onWheel` 拿到组件局部 `x/y` 与 `rootX/rootY`；`children: ({ pressed }) => ...` 可声明按压态；`ime: true` 的节点会自动把隐藏输入框定位到该矩形。
- `ScrollView` 负责裁剪、偏移与滚动条；列表行点击用视口局部 y + 偏移换算行号。
- 运行时仍是 15fps 节流 + 脏标记 + 160ms Bayer 溶解转场；音频播放时持续刷新。
- 轻量 hooks（`src/ui/hooks.js`）：`useRef / useState / useMemo / useCallback / withHookScope`。状态按调用顺序缓存在 `PixelUI` 的槽位里；`useState` 的 setter 修改值后自动 `invalidate()`，`useRef().current` 修改不触发重绘。

```js
import { Column, Pressable, Text, useRef, useState, withHookScope } from './ui/index.js';

function SearchPage() {
  const lastQuery = useRef('');         // 跨渲染持久的可变引用
  const [focused, setFocused] = useState(false);
  return Column({
    w: 'fill', h: 'fill',
    children: [
      Pressable({
        id: 'search-input', w: 'fill', h: 28, ime: true,
        onTap: () => setFocused(true),  // setter 触发 invalidate，下一帧看到 focused === true
        children: () => Text({
          text: focused ? (lastQuery.current || '输入歌名') : '搜索歌曲',
          size: 12, color: '#ffffff',
        }),
      }),
    ],
  });
}

// 条件渲染的页面已用作用域隔离槽位，切页不会串位
page = withHookScope('page:search', () => SearchPage());
```

> hooks 只能在 `view()` 执行期间、按固定顺序调用；不要放进条件分支、循环或 `Pressable` / `Custom` 回调里。`PixelUI.mount()` 会重置槽位，切换分辨率不会重置。

同一套首页布局在三档虚拟屏分辨率下的效果（行高按剩余空间弹性分配）：

![三档虚拟屏分辨率对比](docs/declarative-resolutions.png)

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
## 首页账号块与收藏夹

- 首页左上改为 **B站账号块**：未登录显示默认像素头像与「点击登录 B 站」，已登录显示头像/用户名并进入我的账号页；右侧竖向拆成 **搜索歌曲** 与 **收藏夹** 两块（未登录收藏夹点击先去登录，登录后自动打开收藏夹）。
- 原来的粉色音乐卡与底部橙色「正在播放」卡合并为底部 **音乐卡**：上半显示正在播放信息、喜欢按钮，下半保留上一首 / 播放暂停 / 下一首，整卡点击进入播放页。
- 登录沿用旧版 B 站 App 扫码登录：二维码展示在虚拟屏上，手机扫码确认后自动轮询成功并刷新账号/收藏夹。
- 只用原系统已有玩法：账号信息、收藏夹文件夹与歌曲播放、退出登录；下载 / Webdav 插件仍未在界面暴露入口。
- 自动缓存沿用原系统玩法：默认关闭，设置里可开启；上限三档 300 MB / 1 GB / 2 GB；播放时优先使用已缓存音频，开启后边听边存，超出上限按最近播放时间淘汰最久未播放的条目；设置里可查看已用缓存并清除。
- 声场均衡为 LED 版重写实现（`src/mp3/audioFx.js`）：默认关闭；设置页进入「声场均衡」子面板可开关、选择 7 个 10 段均衡预设、切换自动响度均衡、调节 0–10 dB 音量增强与恢复默认。自动响度均衡会在每首歌累计约 2 秒有效声音后给整首固定补偿（目标 -17 dBFS RMS，最大 ±8 dB），不追逐歌曲内部段落变化。

| 扫码登录 | 我的账号 | B站收藏夹 |
| --- | --- | --- |
| ![扫码登录](docs/led-login.png) | ![我的账号](docs/led-account.png) | ![B站收藏夹](docs/led-favorites.png) |

## 许可证说明

上游仓库 `Van-Echo/BiliMusic-Android` 没有 LICENSE 文件；沿用原约定「保留原仓库全部版权声明、不公开分发」。