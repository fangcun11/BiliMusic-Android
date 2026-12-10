import { Capacitor } from '@capacitor/core'

/**
 * 触觉反馈（对齐 MeiloX 的 HapticFeedbackType 用法）：
 * - tick    → 越过阈值（GestureThresholdActivate），如迷你条滑切歌到一半、下拉刷新到阈值、队列橡皮筋到顶
 * - light   → 轻击落地（seek 松手、切歌完成）
 * - medium  → 收藏/取消收藏
 * - reject  → 操作不可用（Reject）
 *
 * Web/Electron 下直接空转；插件懒加载，避免打包进桌面端首屏。
 */
type Kind = 'tick' | 'light' | 'medium' | 'reject'

type HapticsModule = typeof import('@capacitor/haptics')

let mod: HapticsModule | null = null
let loading: Promise<HapticsModule | null> | null = null
let enabled = true
let lastAt = 0

const MIN_GAP = 40

function load(): Promise<HapticsModule | null> {
  if (mod) return Promise.resolve(mod)
  if (!loading) {
    loading = import('@capacitor/haptics')
      .then(m => {
        mod = m
        return m
      })
      .catch(() => null)
  }
  return loading
}

export function setHapticsEnabled(value: boolean) {
  enabled = value
}

export function haptic(kind: Kind = 'light') {
  if (!enabled) return
  if (!Capacitor.isNativePlatform()) return
  const now = Date.now()
  if (now - lastAt < MIN_GAP) return
  lastAt = now
  void load().then(m => {
    if (!m) return
    try {
      if (kind === 'tick') {
        void m.Haptics.selectionChanged().catch(() => {})
      } else if (kind === 'medium') {
        void m.Haptics.impact({ style: m.ImpactStyle.Medium }).catch(() => {})
      } else if (kind === 'reject') {
        void m.Haptics.notification({ type: m.NotificationType.Warning }).catch(() => {})
      } else {
        void m.Haptics.impact({ style: m.ImpactStyle.Light }).catch(() => {})
      }
    } catch {
      /* 设备不支持时静默 */
    }
  })
}

/** 首次进入时预热插件，避免第一次手势末尾才异步加载 */
export function warmHaptics() {
  if (!enabled || !Capacitor.isNativePlatform()) return
  void load()
}
