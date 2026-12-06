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

## 验证

```bash
npx tsc --noEmit -p tsconfig.json   # 通过
npm run build                        # 通过（vite build）
```

- 移动端 390×844、桌面 1280×860 截图核对：推荐、最近、喜欢、歌单（含详情与选择模式）、本地、搜索（视频 / UP 主 / UP 主空间）、我的、播放页、深色模式、行操作菜单。
- 云主机无法直连 B 站接口，页面数据用 Playwright 路由 mock 验证；真机 / Electron 走原有请求链路。
- 播放页截图（390×844）：`21-real-cover.png`（封面）、`22-real-lyrics.png`（歌词）、`23-real-more.png`（更多弹层）、`24-real-comments.png`（评论）、`25-real-queue.png`（队列）；桌面 1280×860 见 `26-real-desktop.png`（居中 900px 面板）。
