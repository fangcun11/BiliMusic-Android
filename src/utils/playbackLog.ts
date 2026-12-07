/**
 * 播放错误记录。
 *
 * 后台换歌失败时提示只在屏幕上闪一下，退到后台根本看不到；把最近的错误
 * 落一份到 localStorage，设置页可以直接查看，方便定位是网络、接口还是音源问题。
 */
const KEY = 'bilimusic_playback_errors'
const MAX = 20

export interface PlaybackError {
  at: number
  stage: 'source' | 'part' | 'media'
  track: string
  message: string
  hidden: boolean
}

export function recordPlaybackError(entry: Omit<PlaybackError, 'at'>): void {
  try {
    const list = loadPlaybackErrors()
    list.unshift({ ...entry, at: Date.now() })
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)))
  } catch {
    // 记录失败不影响播放
  }
}

export function loadPlaybackErrors(): PlaybackError[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || '[]')
    return Array.isArray(parsed) ? parsed.filter(item => item && typeof item.message === 'string') : []
  } catch {
    return []
  }
}

export function clearPlaybackErrors(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    // ignore
  }
}
