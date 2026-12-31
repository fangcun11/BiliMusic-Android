# BiliMusic Rust + egui 重写

当前目录是 BiliMusic Android 项目的 Rust + egui 重写工作区。目标是**返璞归真**：使用 egui 默认深色工具风组件，不绘制自定义皮肤、木纹、纹理或拟物装饰，只保留一个个人音乐播放器需要的交互。

> 阶段状态：桌面预览骨架 + `core` 第一版已可编译运行。Android eframe 壳、Media3 音频桥与 JNI 在下一阶段接入；现有 `../` 下的 2.5.0 Web/Capacitor 版本暂保持不动，作为功能对照基线。

## 目录结构

```text
rust/
├─ Cargo.toml                 工作区
├─ crates/core/               纯 Rust 核心库（无 UI 依赖，可单测）
│  ├─ src/client.rs           B 站接口：搜索/榜单/playurl/字幕/扫码/收藏夹/Cookie
│  ├─ src/wbi.rs              WBI mixin key 与 w_rid 签名
│  ├─ src/lyrics.rs           字幕清洗、AI 字幕识别、LRC 解析、来源选择
│  ├─ src/cache.rs            自动缓存与 LRU 淘汰
│  ├─ src/audio_fx.rs         10 段 EQ 参数、预置、自动响度均衡、限幅阈值、peaking biquad
│  ├─ src/prefs.rs            本地偏好持久化
│  └─ src/text.rs             HTML 清洗、时长解析、URL 绝对化
├─ crates/app/                egui 界面（第一阶段：桌面预览）
│  ├─ src/app.rs              页面、状态机、后台线程消息
│  ├─ src/fonts.rs            内置中文字体注册
│  └─ assets/                 DroidSansFallbackFull.ttf（中文回退字体）
├─ crates/desktop/            桌面启动壳
└─ android/                   Android 媒体桥接口约定（下一阶段落地）
```

## 当前已迁移

- **搜索与榜单**：WBI 签名搜索、音乐区 `rid=3` 榜单并带旧榜降级；标题 HTML 清洗、时长解析。
- **音频流解析**：分 P 列表 → `playurl`（4048/80 → 16/80 → 1/16 兜底）→ 提取 dash audio / flac / dolby / durl 并映射主备 CDN 与码率。
- **歌词**：`player/v2` 与 `player/wbi/v2` 获取字幕，校验返回的 `bvid/cid` 归属；不因 `is_lock` 过滤；平台 AI 中文字幕优先；同视频字幕不做内容不匹配回退。
  - 第一版暂未迁移 OIAPI QQ 歌词库兜底（旧版仅在完全无字幕时启用），后续按原顺序补齐。
- **扫码登录**：生成二维码、轮询 `86101/86090/86038/0` 状态，Cookie 写入数据目录并在后续请求带上。
- **账号与收藏夹**：`nav` 账号信息、收藏夹文件夹列表、收藏夹视频分页播放。
- **自动缓存**：300 MB / 1 GB / 2 GB 上限，落盘 `index.json` 与缓存文件，按 `last_used_ms` 淘汰最久未使用条目。
- **声场均衡纯逻辑**：10 段频点、7 个预设、前置余量、限幅阈值、2 秒锁定式自动响度均衡、RBJ peaking biquad 系数。
- **本地偏好**：播放模式、音质、自动缓存开关/上限、喜欢列表、声场均衡参数，默认值与旧版一致（自动缓存默认关，响度均衡默认开）。

## 当前界面（egui 默认工具风）

- 顶部：标题 + 页面切换（首页 / 搜索 / 播放 / 播放列表 / 收藏夹 / 登录 / 账号 / 设置）。
- 底部：当前曲目 + 上一首 / 播放暂停 / 下一首 + 进度条（**桌面预览为计时模拟**，不伪造真实音频播放）。
- 首页：快速搜索、音乐区榜单（**仅点击后加载，初始播放列表为空，不预载队列**）、状态摘要。
- 播放页：曲目信息、喜欢、进度、音频解析诊断、歌词来源/轨道/AI 标记与滚动歌词高亮。
- 设置：声场均衡、自动缓存上限/已用/清除、数据目录与偏好保存状态。
- 所有控件均使用 `egui` 默认 `Button / TextEdit / Slider / ComboBox / Checkbox / ScrollArea / Group`，无自定义绘制皮肤。

## 界面截图（egui 默认深色工具风）

| 首页（初始播放列表为空） | 搜索（真实 B 站 WBI 接口） |
| --- | --- |
| ![egui 首页](../docs/rust/egui-home.png) | ![egui 搜索](../docs/rust/egui-search.png) |

## 运行与测试

```bash
cd rust
export PATH="$HOME/.cargo/bin:$PATH"

cargo test -p bilimusic-core     # core 单元测试
cargo run -p bilimusic-core --example live_probe -- "关键词"  # 联调搜索/音频流/字幕
cargo run -p bilimusic-core --example live_probe -- BV1ic411u79d  # 按 BV 号联调
cargo run -p bilimusic-desktop   # 启动桌面预览窗口
```

数据目录默认是 `~/.local/share/bilimusic-rs`（可用 `BILIMUSIC_DATA_DIR` 覆盖），包含：

- `prefs.json`：本地偏好
- `cookies.json`：B 站登录 Cookie
- `cache/`：自动缓存文件与 `index.json`

## 下一阶段

1. Android 壳：`cargo-ndk` + `eframe` Android 后端（优先 OpenGL ES / glow）启动同一 `BiliMusicApp`。
2. Kotlin 音频桥：复用现有 `MediaPlaybackService` 思路升级 Media3 `ExoPlayer` + `MediaSession`，通过 JNI 向 Rust 暴露 `prepare/play/pause/seek/position/ended`，替换桌面计时模拟。
3. 触摸与输入法：增大行高与按钮命中区、拖拽惯性滚动、软键盘避让。
4. 补完 OIAPI QQ 歌词库兜底、头像加载、缓存写入与播放优先读取、声场均衡原生 DSP 接线。
5. 与 2.5.0 功能逐项对齐后再替换旧 Android 壳。
