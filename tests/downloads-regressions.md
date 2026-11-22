# 本地下载与播放控制回归（1.0.8）

## 自动检查

```powershell
node --experimental-vm-modules --test tests/*.test.mjs tests/*.test.ts
./android/gradlew.bat -p android :app:testDebugUnitTest --console=plain
```

2026-11-21：28 项 JS/TS 测试及 Android 原生单元测试通过。下载测试覆盖多 P 去重、离线源映射、丢失文件、失败后刷新音源、取消任务、原生文件持久化及 Range 响应。

`npm run build`、Android debug/release 构建通过。`npx tsc --noEmit` 仍有 5 项本次修改前已有的问题，位于 MainLayout、Sidebar、LoginDialog 和 api.ts；本次改动没有新增类型错误。

## 底部栏与存储

- 在设置页实际勾选 1–7 个底部功能；设置不能取消，始终排在最后；重载后保留选择。
- 在 320、360、390、844 像素宽度，分别检查深浅主题，共 56 种布局：无横向溢出，按钮至少 44 像素宽、58 像素高，文字不换行；单按钮居中。
- Android 14 模拟器通过系统 DownloadManager 下载 6 秒、8 秒的两段 PCM WAV，真实文件位于 `/sdcard/Music/BiliMusic/`。Windows 通过 Electron 流式写入隔离的测试音乐目录。
- 两端断开测试音源服务器后，已下载合集仍可播放、跨 P 拖动及自动续播；本地 `bytes=100-199` 返回 206、100 字节，播放期间没有请求在线音频。
- Windows 真实 B 站音源 `BV1SgWi6yEAz`（李诺 Noomi，《苏州河边》）搜索、下载、从本地文件播放通过。Android 的原生离线读流和解码使用可控 WAV 验证，不将此结果等同于所有真实 CDN 音源均通过。
- 详情页 X 收起详情，应用窗口仍在，播放继续。

## 暂停与继续的复现方法

使用实际音频元素的 `paused`、`currentTime`、`src` 和界面图标联合判断，不能只看图标。测试音频为 6 秒 + 8 秒的两 P 合集，关闭播完自动下一首。

1. 播放/暂停按钮来回切换 4 次；每次实际音频和图标一致。
2. 暂停后拖到总进度 8 秒：应停在 P2 的 2 秒且保持暂停；点播放后继续。
3. 播放中回拖到总进度 1 秒：应切至 P1 的 1 秒并继续播放。
4. 将实际 `audio.play()` 的 Promise 延迟兑现（保留真实播放行为），在 Promise 未完成时按暂停，随后兑现旧 Promise：音频和图标必须保持暂停。
5. 连续按 4 对空格，每对回到暂停；长按空格产生重复 keydown 时，只切换一次。
6. 播完后再次点同一首歌曲、重启应用后再点同一首、同曲目播放全部，应从开头开始。
7. 合集全部结束后直接点播放器播放按钮，应加载 P1，不能只重播末 P。
8. 通过 Android 媒体桥和浏览器 MediaSession 分别发送明确 play/pause。延迟 play Promise 时发送 pause 必须立即暂停；重复 play 或重复 pause 必须保持对应状态。
9. Android 退到桌面后执行系统媒体 play/pause，再回到应用，实际音频与界面保持一致。
10. Windows 收起详情页、焦点留在普通按钮、最小化后恢复窗口，分别按空格仍可正确暂停或播放。

本轮实际修复三个独立缺陷：同 ID 的播放请求没有触发重载；媒体控制依赖尚未更新的 `isPlaying` 而漏掉暂停；播完合集后只重播末 P。前两个通过独立的播放请求计数与明确 resume/pause 处理，第三个在结束后恢复时重新加载首 P。
