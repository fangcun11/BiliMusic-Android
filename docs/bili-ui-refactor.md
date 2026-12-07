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
## 验证

```bash
npx tsc --noEmit -p tsconfig.json   # 通过
npm run build                        # 通过（vite build）
```

- 移动端 390×844、桌面 1280×860 截图核对：推荐、最近、喜欢、歌单（含详情与选择模式）、本地、搜索（视频 / UP 主 / UP 主空间）、我的、播放页、深色模式、行操作菜单。
- 云主机无法直连 B 站接口，页面数据用 Playwright 路由 mock 验证；真机 / Electron 走原有请求链路。
- 播放页截图（390×844）：`21-real-cover.png`（封面）、`22-real-lyrics.png`（歌词）、`23-real-more.png`（更多弹层）、`24-real-comments.png`（评论）、`25-real-queue.png`（队列）；桌面 1280×860 见 `26-real-desktop.png`（居中 900px 面板）。

## 2026-12 UIUX 审计修复（P0/P1/P2 全量）

上一轮审计提出的问题按优先级修完，**不新增任何玩法**，只改表达层与交互路径。

### 新增的共享原语

| 原语 | 位置 | 用途 |
| --- | --- | --- |
| `PageHeader` + `usePageBack` | `src/components/bili/ui.tsx` | 二级页统一标题栏：左返回（有历史 `navigate(-1)`，直接开链接回 `backTo`）、中间标题/副标题、右侧操作 |
| `confirmAction` + `ConfirmHost` | `src/components/bili/Confirm.tsx` | Promise 式确认弹层，替代 `window.confirm`；`danger: true` 出红色确认按钮，`ConfirmHost` 挂在 `MainLayout` |
| 设计 token | `src/styles/bili.css` | `--bl-r-1..4`（4/8/12/16）、`--bl-sp-1..4`（4/8/12/16）、`--bl-fs-cap/meta/body`（11/12/14），圆角与间距只在这几档取值 |
| 覆盖层样式 | `src/styles/audit-*.css` | 按主题拆成 shell / pages / mine / settings / search 五个覆盖层；**必须在 `main.tsx` 里排在 `bili.css` 之后**，否则同优先级规则会被基础样式盖掉 |

### P0

1. **顶栏头像 → `/mine`**（原来跳 `/settings`）。同时顶栏隐藏条件扩到所有自带页内标题栏的路由（`/search`、`/mine`、`/downloads`、`/settings*`、`/favorites`、`/playlists*`、`/subs`、`/favs*`），避免「顶栏 + 页头」两条横栏叠放；tab 根页 `/recommend`、`/recent` 仍保留顶栏。
2. **二级页补页内返回**：设置、我喜欢、我的歌单、B站收藏夹（含收藏夹内容）、订阅管理统一换成 `PageHeader`；`/downloads` 用 `showBack={false}` 的同一组件。
3. **底栏至少 3 项**：`normalizeMobileTabs` 不足 3 项时按默认顺序补齐，`toggleMobileTab` 在低于下限时拒绝取消并在设置页给出「至少保留 3 项」提示；「我的」的选中态覆盖它的全部子页。
4. **我的页补搜索入口**（搜索 tab 可能被用户关掉），并去掉「我喜欢」「B站收藏夹」在两个列表里各出现一次的重复。
5. **最近页标题不再被动作按钮挤断**：区块标题 `flex: 1 1 auto` + 单行省略，动作区 `flex: 0 0 auto`，`清空` 收成红色图标按钮。

### P1

1. **TrackRow 紧凑化**：默认 `compact = true`，小方封面 56px + 单行标题 + 12px 级副标题，一屏从 5 行提到 8~9 行；需要大图时传 `compact={false}`。
2. **术语统一**：底部 tab 与页面标题用「本地」，用户主动下载叫「已下载」，边听边存叫「自动缓存」；本地喜欢列表叫「我喜欢」（菜单里也是「喜欢 / 取消喜欢」），B 站账号的才叫「收藏夹 / B站收藏夹」；统一用「订阅」不用「关注」。
3. **设置改分组 + 子页**：`/settings` 变成 7 个入口行（图标 + 分组名 + 真实状态摘要），高级项收进子页 `/settings/play|fx|download|look|transfer|sync|about`；10 段 EQ 只在 `fx`，WebDAV 只在 `sync`。
4. **搜索单曲聚合**：视频结果按归一化曲名归并（剥 `【】[]（）()` 包裹、按 `空格 / · ｜ |` 剥离首尾修饰词：官方/MV/钢琴版/Live/翻唱/完整版/1080P/4K/高清修复…），同曲多版本合并成一行显示「N 个版本」，点开底部 Sheet 逐个播；纯前端聚合，不新增接口请求，分页顺序不变。只剥词表内的独立片段，`晴天` 与 `晴天娃娃` 不会被并到一起。
5. **底部留白按有无播放动态计算**：`MainLayout` 给 `.bl-app` 打 `data-playing`，有歌时 `padding-bottom` 加上迷你条高度。
6. **所有 `window.confirm` 换成确认弹层**（队列清空、最近清空、删除下载、删除歌单、清空搜索历史），删除类走 `danger` 红色。

### P2

1. **次级文字对比度**：`--bl-text-3` 由 `#9499a0`（白底 2.9:1）提到 `#6f747c`（约 4.6:1），深色 `#9aa1a9`。
2. **圆角/间距/字号 token 化**：按钮、封面、卡片、Sheet、页头统一走 `--bl-r-*` / `--bl-sp-*` / `--bl-fs-*`。
3. **粉色只做内容强调**：当前播放、选中、喜欢、订阅态用粉；分组图标、序号、日期标题、装饰图标、搜索按钮一律中性色（原 `.bl-grp__ic`、`.bl-mine__q`、`.bl-me-entry__ic`、`.bl-row__rk--top`、推荐页标题图标都已改）。
4. **删除类操作红色区分**：`.bl-act-row.is-danger`（菜单行）、`.bl-btn--danger`（确认按钮）、`.bl-iconbtn.is-danger`（列表头图标按钮）。
5. **chips / 开关无障碍**：chips 与订阅按钮补 `aria-pressed`，开关本来就是 `role="switch"` + `aria-checked`，纯图标按钮补 `aria-label`；新增统一 `:focus-visible` 焦点环（蓝 `--bl-blue`）与 `prefers-reduced-motion` 降级。
6. **长列表虚拟化**：`.bl-list .bl-row` 用 `content-visibility: auto` + `contain-intrinsic-size: auto 72px`，滚动到哪渲染到哪，不引入新依赖。

### 验证

- `npx tsc --noEmit -p tsconfig.json`、`npm run build`、`npx cap sync android`、`./gradlew assembleDebug` 全通过（`android/app/build/outputs/apk/debug/app-debug.apk`）。
- Playwright（390×844，路由 mock）逐页截图核对：我的、设置首页与 `play/fx/look/download/sync/about` 子页、我喜欢、歌单列表与详情、本地、订阅管理、最近、搜索（含聚合与「N 个版本」Sheet）、推荐、深色模式。
- 覆盖层样式必须在 `bili.css` 之后加载，这是 `audit-*.css` 唯一的加载约束。

## 2026-12 UIUX 复查修复 · 第二轮（17 条）

上一轮修复后复查出的遗留问题，按 P0 → P1 → P2 处理，全部落在既有玩法之内，不新增功能。

### P0

1. **加载更多失败有出口**：`Recommend` 的「加载更多」区分为 `idle / loading / error / done` 四态，失败时按钮变「加载失败，点击重试」并保持可点；分页计数在失败时**不推进**，重试重拉的是同一页。
   - 根因在服务层：`fetchSubscriptionPage` 原来把每个 UP 的失败都吞掉，全失败时返回 `[]`，上层无法区分「真的没有更多」和「这一页拉挂了」，于是静默退回「已经到底了」。现在单个 UP 失败仍不影响时间线，但**全部失败会抛错**，让失败态真正可达。
2. **选中 UP 后只拉这位 UP**：每位 UP 独立缓存 `upCache` / 分页计数 `upPageRef` / 加载与结束状态；点选时懒加载其第 1 页，之后「加载更多」只递增这位 UP 的页码，返回空页即显示「已到 {UP 名} 的最新投稿」并禁用按钮，不再出现「点了一直 0 条像卡死」。切换 UP 不清空他人缓存，重复点选不再重新请求。
3. **订阅管理三个批量动作都要确认**：「全部订阅（12 位）」与「恢复默认」都走 `confirmAction` 弹层，描述里写明当前已订阅数、本次新增数（恢复默认标红为覆盖操作）；确认后出现 8 秒撤销条，点「撤销」用快照回滚并落盘。已全部订阅时「全部订阅」按钮置灰。
4. **定时播放可见**：迷你播放条在 `sleepRemaining !== null` 时显示「时钟图标 + 剩余时长」角标（与全屏播放页 `formatSleep` 同口径：`m:ss` / `N 秒`），点击进入播放页定时面板；未开定时不显示任何角标。
5. **迷你条补上一首与喜欢**：`player.prev` 与 `player.toggleLike(currentTrack.id)`，喜欢用实心心脏 + 粉色 + `aria-pressed`，与全屏播放页一致。

### P1

6. **搜索胶囊只在搜索 tab 被关掉时出现**：`normalizeMobileTabs(settings.mobileTabs).includes('search')` 为真时整块不渲染（连容器一起），底栏含搜索时页首不留空容器与多余留白。
7. **数据数字只留一处**：头部统计行（喜欢 / 歌单 / 订阅 UP）保留大数字并改为可点入口，分别跳 `/favorites`、`/playlists`、`/subs`，各带 `aria-label`；「我的服务」行去掉右侧数字与副标题里的计数。
8. **快捷区不再占整行的空洞**：最近播放 / 本地由 4 列网格改为一行横向紧凑胶囊（术语统一为「本地」）。
9. **未登录登录按钮上移**：登录移到昵称右侧，与已登录「退出」同槽位的中性描边按钮，页底大按钮删除。
10. **订阅流密度切换**：区块标题右侧加「大图 / 紧凑」分段控件（`aria-pressed`），默认大图（原分组大图行），紧凑模式用既有 `TrackRow compact`；切换不触发请求。窄屏（≤480px）下标题独占一行、控件与列表操作换到第二行右对齐，避免标题被压成半截字。
11. **空态给动作**：我喜欢（去搜索喜欢的歌 / 去订阅 UP 主）、最近（去搜索听歌）、本地（去搜索 / 管理订阅，desc 说明下载入口在歌曲菜单）。
12. **设置首页每行只留一个状态**：音质档位 / 音效开关 / 缓存上限或「自动缓存关」 / 主题 / 本地歌单数 / 已配置或未配置 WebDAV / 版本号，全部取真实数据。

### P2

13. **chips 计数标签**：订阅流与订阅管理的计数由 `<i>` 改为 `<span aria-hidden="true">`，样式在新覆盖层里按原观感复刻。
14. **计数不再每次渲染 filter**：订阅管理 `countByCat`、订阅流 `countByMid` 均用 `useMemo` 一次算好。
15. **统一转场语言**：新增 `src/components/bili/Transitions.tsx` 作为参数唯一来源——进入 `opacity 0→1 + y 8px`、0.20s ease-out，退出只淡出 0.15s，只动 `opacity/transform`；`useViewMotion()` 供页内子视图（搜索的 UP 主空间 / 加载中 / 结果 / 空态，已去掉原 `x: 24` 横滑），`RouteTransition` 包住 `MainLayout` 的 `Outlet`，tab 切换与进二级页共用一套。`prefers-reduced-motion` 在 JS 与 CSS 两层都降级。
16. **「管理」图标语义**：订阅条右侧的齿轮 `Settings2` 换成 `Users`，与设置入口区分。
17. **顶栏策略**：品牌顶栏只保留在首页 `/recommend`，`TopBar` 隐藏名单补 `/recent`；最近页改用自带 `PageHeader`（无返回箭头、右侧播放全部 / 全部入列 / 清空），原区块标题拆除，不再出现「顶栏 + 页头」两条。

### 覆盖层加载顺序

新增的 `audit2-feed.css`、`audit2-player.css`、`audit2-empty.css`、`audit2-motion.css` 统一在 `src/main.tsx` 里紧跟 `audit-search.css` 之后 import，**不要**在组件内 import（Vite 会把组件级 CSS 排到 `bili.css` 之前，同优先级规则会被基础样式盖掉）。

### 验证

- `npx tsc --noEmit -p tsconfig.json` 通过；`npm run build`、`npx cap sync android`、`./gradlew assembleDebug` 通过（`android/app/build/outputs/apk/debug/app-debug.apk`）。
- Playwright 390×844 全量走查（路由桩模拟 nav / 空间投稿 / 搜索接口）：推荐默认与紧凑、加载更多失败与重试、单 UP 到末尾、订阅确认与撤销、我的页四态（登录 × 搜索 tab 开关）、最近（有数据/空态）、我喜欢空态、本地空态、设置首页、迷你条（含定时角标与喜欢切换）、搜索空态与结果。断言覆盖：chips 无 `<i>`、标题不溢出、空态按钮文案、撤销回滚到 6 位、四个迷你条按钮的 `aria-label`、减动效无报错。
- **真机未验证**：`adb connect 192.168.31.191:33869 / :5555` 均为 `offline`，`ping 192.168.31.191` 无响应（超时），`adb mdns services` 无结果，真机走查无法进行；需在手机上重新打开无线调试并提供配对码后再补一次真机核对。
