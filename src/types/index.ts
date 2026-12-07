export interface Track {
  id: string
  title: string
  artist: string
  coverUrl: string
  duration: number
  videoUrl: string
  bvid: string
  // 音乐中心曲目的顶层 avid+cid：当 bvid 稿件不存在（-404）时回退直取音乐流
  aid?: string | number
  cid?: string | number
  playCount: number
  isLiked: boolean
  likedAt?: string // 收藏时间，供云同步按 like/unlike 时间合并
}

export interface Playlist {
  id: string
  name: string
  description?: string
  coverUrl: string
  tracks: Track[]
  createdAt: string
  updatedAt: string
}

// 删除墓碑：双向同步时区分「在此端删除」与「此端从未有过」，避免删除项被对端复活
export interface Tombstone {
  id: string
  deletedAt: string
}

export type ThemeMode = 'light' | 'dark' | 'system'
export type RepeatMode = 'none' | 'one' | 'all'
export type SidebarState = 'expanded' | 'collapsed' | 'auto'

export interface AppSettings {
  mobileTabs: import('@/utils/mobileTabs').MobileTabId[]
  sidebarState: SidebarState
  playQuality: '标准' | '高品质' | '无损'
  downloadQuality: '标准' | '高品质' | '无损'
  downloadDir: string
  autoPlay: boolean
  showLyrics: boolean
  /** 边听边缓存到 App 私有目录，按容量上限淘汰最久未播放的条目 */
  autoCache: boolean
  /** 自动缓存容量上限（MB） */
  cacheLimitMb: number
  /** 歌曲过渡：上一首结束前音量渐弱，下一首开始时渐强 */
  transitionFade: boolean
  /** 过渡时长（秒） */
  transitionSeconds: number
  /** 音效（Web Audio 均衡器）总开关 */
  fxEnabled: boolean
  /** 均衡器预设 key */
  eqPreset: string
  /** 10 段增益（dB） */
  eqBands: number[]
  /** 音量增强（dB，0~10），输出端有限幅器兜底 */
  boostDb: number
  /** 播放倍速 */
  playbackRate: number
}

export type NavItem = {
  icon: string
  label: string
  path: string
}

export interface UserInfo {
  isLogin: boolean
  mid: number
  uname: string
  face: string
  vipType: number
  vipStatus: number
}
