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
3. 播放页改为全屏层，按播放器页式的「舞台 + 卡片流」排布：16:9 舞台（歌词态拉高到 62vh，封面虚化压暗，歌词直接叠在舞台上）+ 顶部导航 + 底部进度条；舞台下方是可滚动卡片流——歌曲信息卡（标题、UP 主行、传输键、「词」开关、喜欢/下载/队列/评论/打开视频）、「接下来播放」三首预览 + `全部 N 首`、「评论 · N」两条预览 + `查看全部`。
4. 歌词 / 队列 / 评论不再用页签：歌词是舞台叠加层，队列与评论改为底部弹层；迷你条与播放页内的队列、评论入口直接落到对应弹层。进入播放页即预取第一页评论，供预览卡显示条数与内容。
5. `PlayerSlider` 换成原生 `input[type=range]` 封装（`Range`）。
6. 登录、歌单新建/编辑改为哔哩哔哩风格居中标模；行菜单、多选「更多」为底部弹层。
7. 清空队列 / 清空最近 / 删除下载 / 删除歌单仍使用 `window.confirm`，与旧行为一致。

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
- 播放页布局截图（390×844）：`design/bili-refactor/07-player-lyrics.png`（歌词态）、`08-player-body.png`（正文卡片流）、`09-player-queue.png`（队列弹层）、`10-player-comments.png`（评论弹层）。
