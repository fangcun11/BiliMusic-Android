# 哔哩哔哩风格 UI 重构说明

本文件记录 2026-12 这一轮「按哔哩哔哩原型重构 UI」的落地方式，方便后续维护时不踩坑。

## 目标与约束

- 视觉与交互对齐已交付的哔哩哔哩风格移动端原型：粉色主色、16:9 封面横排列表、全屏播放页、底部弹层操作菜单。
- **只迁移原系统已有玩法**，不新增功能；所有页面能力与 v1.0.9 一致。
- UI/UX 以移动端为主，桌面端沿用同一套单列布局（最宽 900px）。

## 分层

| 层 | 位置 | 说明 |
| --- | --- | --- |
| 设计变量与样式 | `src/styles/bili.css` | 全部类名 `bl-` 前缀、变量 `--bl-` 前缀；深浅色分别挂在 `:root` 与 `[data-theme="dark"]` |
| 共享组件 | `src/components/bili/ui.tsx` | Page / Section / Btn / Cover / TrackRow / Empty / SubTabs / Sheet / Accordion / Range |
| 行操作菜单 | `src/components/bili/TrackMenu.tsx` | `TrackMenuProvider` + `useTrackMenu()`，底部弹层 |
| 列表级操作 | `src/components/bili/ListActions.tsx` | 播放全部 / 全部入列 |
| 队列 | `src/components/QueueList.tsx` | 多选、全选、移除、清空、创建为歌单、拖拽排序 |
| 外壳 | `src/components/layout/*` | TitleBar（仅 Electron）、TopBar、`main#bl-view`、悬浮迷你条、TabBar、NowPlaying |
| 页面 | `src/pages/*` | 推荐 / 最近 / 喜欢 / 歌单 / 本地 / 搜索 / 我的 |

业务层未改动：`PlayerContext`、`AuthContext`、`AddToPlaylistContext`、`useDownloads`、`useLyrics`、`usePlaybackMode`、`storage` / `sync` / `downloads` / `bilibiliApi` 全部沿用。

## 主要变化

1. 移除左侧 Sidebar 与 `Discover` 首页，`/` 与 `/discover` 重定向到 `/recommend`。
2. 歌曲统一为 B 站视频式行：封面（16:9，带播放量与时长角标）+ 两行标题 + `⋯` 菜单。
3. 播放页按「音乐播放器」而非视频页重做：整层深色 + 当前封面模糊铺底，顶栏只有「收起 / 正在播放 / ⋯」；主体是一张静态圆角方块封面（`min(78vw,46vh,340px)`，不做唱片与唱针），点封面切歌词、歌词页左上角小图返回封面；封面下方是歌名行（右侧喜欢 + 评论）、UP 主行、白细线进度条，再往下是「队列 / 上一首 / 播放 / 下一首 / 循环」五个传输键。没有舞台、没有卡片流、没有页签。
4. `⋯` 弹出「更多」底部弹层：下载、在浏览器打开视频、搜索歌词（桌面端另有全屏）；底部不再有常驻的下载 / 打开视频按钮。队列与评论也走底部弹层，迷你条与播放页内的队列、评论入口直接落到对应弹层；「搜索歌词」先切到歌词态再自动弹出搜索框。进入播放页即预取第一页评论。
5. `PlayerSlider` 换成原生 `input[type=range]` 封装（`Range`）。
6. 登录、歌单新建/编辑改为哔哩哔哩风格居中标模；行菜单、多选「更多」为底部弹层。
7. 清空队列 / 清空最近 / 删除下载 / 删除歌单仍使用 `window.confirm`，与旧行为一致。

## Android 返回键

`@capacitor/app` 的 `backButton` 事件在 `MainLayout` 里统一接管，按「后注册先执行」的栈逐层回退：

1. 浮层与页面内临时状态（`src/services/backStack.ts` + `useBackHandler`）：底部弹层（行菜单、更多、队列、评论、歌词搜索）、登录弹窗、歌单新建/编辑、添加到歌单、播放页、歌单多选模式。
2. 路由层级：`location.key !== 'default'` 时 `navigate(-1)`。
3. 已在根路由：`App.minimizeApp()` 退到后台，播放不中断。

桌面与网页端不注册该监听，行为不变。

## B站收藏夹

入口在「设置（我的）」账号卡片下方，「我的收藏夹」一行（未登录时点击直接弹扫码登录）。两级页面，均为只读：

1. `/favs`：`getFavoriteFolders(mid)` 列出默认收藏夹与自建收藏夹，标注视频数与是否私密；
2. `/favs/:folderId`：`getFavVideos(mediaId, pn, ps)` 分页取内容，行复用 `TrackRow`，「播放全部 / 全部入列」复用 `ListActions`，「加载更多」按 `has_more` 追加；播放走既有 `playNow`，不额外拉稿件详情。

用 `getUserInfo()`（`/x/web-interface/nav`）判定登录，避免本地缓存登录态过期导致空列表；-101 / -403 / 412 分别给出登录、私密无权限、限流提示。

## 已删除的旧表现层

`AppleMusicPage`、`PlayQueue`、`PlayerSlider`、`TrackActions`、`TrackListActions`、`DownloadButton`、`AddToPlaylistButton`、`layout/Sidebar`、`pages/Discover`。

> `src/styles/index.css` 暂未裁剪（约 4.5k 行旧样式），当前仅作为基础 reset 与字体变量存在，新界面不依赖其中的组件类。


## 无音轨视频的播放兜底

部分视频没有独立音轨（`dash.audio` 为 null），原来的实现直接抛 `No audio stream available` 失败。现在分三层取值：

1. **DASH 音轨**：`playurl` 的 `fnval` 从 `16` 提到 `4048`，一次拿回全部可用 DASH 流；4048 里的 4K/8K/杜比视界位需要大会员，未登录或非会员可能被直接拒（-404），所以失败或拿不到 `dash` 时自动回退 `fnval=16`；候选顺序为常规 AAC（`dash.audio`，按带宽降序）→ Hi-Res 无损（`dash.flac.audio`）→ 杜比全景声（`dash.dolby.audio`，多数 WebView 解不了，排最后）。
2. **MP4 合一流**：DASH 完全没有音轨时，用 `fnval=1&qn=16` 再请求一次（360P 流畅是 MP4 唯一保证存在的清晰度，新稿件的高清只有 DASH，用 qn=64 请求会直接失败；兜底请求失败时按「没有音轨」处理，不把接口错误抛给用户），取 `durl[0].url`（音视频合一 mp4）。`<audio>` 不认 `video/mp4`，所以播放内核会换成隐藏的 `<video>`（1px、移出可视区），只听声音不出画。
3. **真无音轨**：两层都没有就按原样报错「该视频没有音轨」，不做提示 UI 或列表标识。音源解析阶段的错误文案会直接透出到 toast，不再统一显示成「音频加载失败」。

播放内核由 `PlayerContext` 的 `createMedia(kind)` / `ensureMedia(container)` 管理：同类音源复用同一元素，跨类时销毁旧元素（解绑监听、释放解码器）再重建，避免切歌后旧流继续缓冲。下载链路同步改用 `collectAudioStreams()`，音质选择逻辑不变。

验证（Playwright 路由 mock，`/tmp/audiotest.py`、`/tmp/switchtest.py`、`/tmp/audioplay.py`）：常规/杜比/无损取源 3 例、DASH 全空转 MP4 合流、真无音轨报错，以及 `audio → video`、`video → audio` 双向内核切换均通过。


## 自动缓存（按容量淘汰）

设置 →「下载」分组里的「自动缓存」：边听边把音频存一份到 **App 私有目录**（`getCacheDir()/bilimusic-cache`），与「下载」分开。

- 为什么不复用下载：下载走系统 DownloadManager 写公共 `Music/BiliMusic/`，属于用户可见的音乐资产，会被媒体扫描入库；自动缓存如果写那里，就会出现「凭空多歌、又被自动删」。私有目录卸载即清空、删除零权限、容量可控。
- 淘汰规则：按文件实际大小累计，超出上限时从**最久未播放**（`lastUsed`）的条目开始删，正在下载的跳过；单文件超过上限则不缓存。
- 播放优先取本地：用户下载 > 自动缓存 > 在线音源。缓存命中的 `cid` 直接播 `https://localhost/__cache/{cid}`（与 `/__downloads/` 同一套 WebView 拦截 + Range 支持），离线也能听。
- 只缓存独立音轨；MP4 合流（无音轨兜底）体积太大，不入缓存。
- 关闭开关只是不再新增，已缓存的继续命中；设置里的「清除」和调小上限会立即触发淘汰。启动时按当前上限清一次。
- 默认关闭，上限 300MB / 1GB / 2GB（默认 1GB）。

原生实现：`AutoCachePlugin`（`enqueue` / `list` / `touch` / `remove` / `trim` / `clear` + 静态 `openLocal`），`MainActivity` 注册插件并把 `/__cache/` 路由接到 `openLocal`。

## 后台播放（锁屏 / 切后台）

WebView 里的音频在前台正常，退到后台会「进度在走但没声音」：Chromium 在 App 不可见时会释放自己的音频焦点，系统随即静音，但 media 元素的播放状态没有变。修复放在前台服务里：

- `MediaPlaybackService` 在播放时申请 `AUDIOFOCUS_GAIN`（`USAGE_MEDIA` / `CONTENT_TYPE_MUSIC`），暂停时释放，音频输出不再被系统掐掉；
- 同时持有 `PARTIAL_WAKE_LOCK` 与 `WIFI_MODE_FULL_HIGH_PERF`，避免锁屏后 CPU 休眠 / 网络降速影响流式播放；
- 焦点真正丢失（`AUDIOFOCUS_LOSS`）时向前端发 `pause`，状态与通知栏保持一致；
- 只在播放状态翻转时申请/释放，避免 `syncState` 高频调用重复请求焦点。

前端配合：播放内核（`audio` / `video`）统一挂到不可见容器而不是 `new Audio()` 游离对象，避免被 WebView 当作临时媒体；`visibilitychange` 回前台时若该播但已暂停，自动续播一次。
## 验证

```bash
npx tsc --noEmit -p tsconfig.json   # 通过
npm run build                        # 通过（vite build）
```

- 移动端 390×844、桌面 1280×860 截图核对：推荐、最近、喜欢、歌单（含详情与选择模式）、本地、搜索（视频 / UP 主 / UP 主空间）、我的、播放页、深色模式、行操作菜单。
- 云主机无法直连 B 站接口，页面数据用 Playwright 路由 mock 验证；真机 / Electron 走原有请求链路。
- 播放页截图（390×844）：`21-real-cover.png`（封面）、`22-real-lyrics.png`（歌词）、`23-real-more.png`（更多弹层）、`24-real-comments.png`（评论）、`25-real-queue.png`（队列）；桌面 1280×860 见 `26-real-desktop.png`（居中 900px 面板）。
