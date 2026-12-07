import { createContext, useContext, useState, useCallback, useMemo, useRef, useEffect, type ReactNode } from 'react'
import type { Track, RepeatMode } from '@/types'
import { extractAudio, extractAudioPart } from '@/services/api'
import type { PartAudioSource, TrackSource } from '@/services/bilibiliApi'
import { locatePlaybackPosition, timelineDuration } from '@/utils/playbackTimeline'
import { addRecentTrack, toggleFavoriteTrack, loadFavoriteTracks, FAVORITES_CHANGED_EVENT } from '@/utils/storage'
import { syncMediaState, stopMediaService, onMediaCommand, onMediaSeek } from '@/utils/mediaBridge'
import { isMobilePlatform } from '@/hooks/useIsMobile'
import { useAppSettings } from '@/hooks/useAppSettings'
import { attachMedia, fxAttached, needsCors, resume as resumeFx, setBoost as setFxBoost, setEnabled as setFxEnabled, setGains as setFxGains } from '@/services/audioFx'
import { getDownloadedSource } from '@/services/downloads'
import { cachedIds, cacheUrl, touchCached, enqueueCache, cacheLimitBytes } from '@/services/autoCache'
import { recordPlaybackError } from '@/utils/playbackLog'

/** 定时结束前音量线性降到 0 的时长（秒） */
const SLEEP_FADE_SECONDS = 20

// 移动端：APP 内音量恒为最大（用户用系统音量键调节）
const IS_MOBILE = isMobilePlatform()

interface PlayerState {
  currentTrack: Track | null
  isPlaying: boolean
  volume: number
  isMuted: boolean
  repeatMode: RepeatMode
  isShuffled: boolean
  queue: Track[]
  loadingAudio: boolean
  playbackRate: number
}

interface PlayerActions {
  play: (track: Track) => void
  pause: () => void
  togglePlay: () => void
  next: () => void
  prev: () => void
  setVolume: (v: number) => void
  setIsMuted: (m: boolean) => void
  setRepeatMode: (m: RepeatMode) => void
  setIsShuffled: (s: boolean) => void
  addToQueue: (track: Track) => void
  addTracksToQueue: (tracks: Track[]) => void
  removeFromQueue: (trackId: string) => void
  removeMultipleFromQueue: (trackIds: string[]) => void
  moveInQueue: (fromIndex: number, toIndex: number) => void
  playNow: (track: Track) => void
  playNext: (track: Track) => void
  playTracksNext: (tracks: Track[]) => void
  clearQueue: () => void
  toggleLike: (trackId: string) => void
  playAll: (tracks: Track[]) => void
  playFromQueue: (index: number) => void
  showToast: (msg: string) => void
  /** 定时播放剩余秒数；null 表示未设置 */
  sleepRemaining: number | null
  /** 设定定时播放（分钟）；传 null 取消 */
  setSleepTimer: (minutes: number | null) => void
  /** 播放倍速 */
  setPlaybackRate: (rate: number) => void
}

interface PlayerProgress {
  progress: number
  duration: number
  setProgress: (p: number) => void
}

type PlayerContext = PlayerState & PlayerActions

interface PersistedPlayerState {
  currentTrack: Track | null
  queue: Track[]
  progress: number
  duration: number
  volume: number
  isMuted: boolean
  repeatMode: RepeatMode
  isShuffled: boolean
  wasPlaying: boolean
  currentIndex: number
}

const PlayerContext = createContext<PlayerContext | null>(null)
const PlayerProgressContext = createContext<PlayerProgress | null>(null)
const PLAYER_STATE_KEY = 'bilimusic_player_state'

function loadPersistedPlayerState(): PersistedPlayerState {
  const fallbackVolume = localStorage.getItem('bilimusic_volume')
  const fallback: PersistedPlayerState = {
    currentTrack: null,
    queue: [],
    progress: 0,
    duration: 0,
    volume: fallbackVolume ? parseInt(fallbackVolume) : 80,
    isMuted: false,
    repeatMode: 'none',
    isShuffled: false,
    wasPlaying: false,
    currentIndex: -1,
  }

  try {
    const raw = localStorage.getItem(PLAYER_STATE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<PersistedPlayerState>
    const queue = Array.isArray(parsed.queue) ? parsed.queue : []
    return {
      ...fallback,
      ...parsed,
      currentTrack: parsed.currentTrack || null,
      queue,
      progress: Math.max(0, Number(parsed.progress || 0)),
      duration: Math.max(0, Number(parsed.duration || 0)),
      volume: Math.min(100, Math.max(0, Number(parsed.volume ?? fallback.volume))),
      currentIndex: Number.isFinite(parsed.currentIndex) ? Number(parsed.currentIndex) : -1,
      repeatMode: parsed.repeatMode === 'one' || parsed.repeatMode === 'all' ? parsed.repeatMode : 'none',
    }
  } catch {
    return fallback
  }
}

function shuffleArray<T>(arr: T[]): T[] {
  const a = [...arr]
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]]
  }
  return a
}

function insertTracksAfter(queue: Track[], tracks: Track[], anchorId?: string): Track[] {
  const movedIds = new Set(tracks.map(track => track.id))
  const rest = queue.filter(track => !movedIds.has(track.id))
  const at = rest.findIndex(track => track.id === anchorId) + 1
  return [...rest.slice(0, at), ...tracks, ...rest.slice(at)]
}

function shouldIgnoreSpaceShortcut(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target instanceof HTMLElement && target.isContentEditable) return true
  if (target.closest('input, textarea, select, [role="textbox"], [role="searchbox"], [role="combobox"]')) return true
  // 普通按钮和滑条上的空格也控制播放；切回窗口时仍可能保留这些控件的焦点。
  // 设置开关、复选框等保留自身的空格操作。
  return Boolean(target.closest('[role="switch"], [role="checkbox"], [role="radio"], [role="listbox"], [role="menu"]'))
}

function getArtworkType(url: string): string | undefined {
  if (/\.webp($|\?)/i.test(url)) return 'image/webp'
  if (/\.png($|\?)/i.test(url)) return 'image/png'
  if (/\.(jpe?g)($|\?)/i.test(url)) return 'image/jpeg'
  return undefined
}

function setMediaSessionAction(action: MediaSessionAction, handler: MediaSessionActionHandler | null): void {
  try {
    navigator.mediaSession.setActionHandler(action, handler)
  } catch {
    // Some Chromium/Electron platform builds expose only part of the action set.
  }
}

function clearMediaSessionActions(actions: MediaSessionAction[]): void {
  actions.forEach(action => setMediaSessionAction(action, null))
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const { settings, setAppSettings } = useAppSettings()
  const restoredRef = useRef(loadPersistedPlayerState())
  const [currentTrack, setCurrentTrack] = useState<Track | null>(() => restoredRef.current.currentTrack)
  const [isPlaying, setIsPlaying] = useState(() => Boolean(restoredRef.current.currentTrack && restoredRef.current.wasPlaying))
  const [progress, setProgress] = useState(() => restoredRef.current.progress)
  const [duration, setDuration] = useState(() => restoredRef.current.duration)
  const [volume, setVolumeState] = useState(() => restoredRef.current.volume)
  const [isMuted, setIsMuted] = useState(() => restoredRef.current.isMuted)
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(() => restoredRef.current.repeatMode)
  const [isShuffled, setIsShuffled] = useState(() => restoredRef.current.isShuffled)
  const [queue, setQueue] = useState<Track[]>(() => restoredRef.current.queue)
  const [loadingAudio, setLoadingAudio] = useState(false)
  const [playbackRequest, setPlaybackRequest] = useState(0)
  const [toast, setToast] = useState<string | null>(null)

  /**
   * 播放内核。绝大多数音源是独立音轨，用 <audio>；少数视频没有音轨只能取
   * MP4 合一流，此时 <audio> 不认 video/mp4，换成隐藏的 <video> 只出声不出画。
   */
  const audioRef = useRef<HTMLMediaElement | null>(null)
  const mediaKindRef = useRef<'audio' | 'video'>('audio')
  const disposeMediaRef = useRef<(() => void) | null>(null)
  const handleTrackEndRef = useRef<() => void>(() => {})
  const volumeStateRef = useRef({ volume, isMuted })
  const [sleepRemaining, setSleepRemaining] = useState<number | null>(null)
  // 音量统一出口：基准音量 × 定时渐弱系数 × 歌曲过渡系数，避免多处直接改 media.volume
  const sleepFactorRef = useRef(1)
  const transitionFactorRef = useRef(1)
  const fadeInPendingRef = useRef(false)
  const fadeInStartedAtRef = useRef<number | null>(null)
  const transitionRef = useRef({ enabled: settings.transitionFade, seconds: settings.transitionSeconds })
  // 音效：接上 Web Audio 后音量仍走 media.volume，这里只负责链路与均衡器增益
  const fxEnabledRef = useRef(settings.fxEnabled)
  const playbackRateRef = useRef(settings.playbackRate)
  // 打开音效时，当前元素可能是在没有 CORS 的情况下加载的，只能重建内核再重新加载
  const fxRebuildRef = useRef(false)
  // 用结束时间戳而不是每秒递减：后台定时器会被系统降频，按秒减会越走越慢
  const sleepEndsAtRef = useRef<number | null>(null)
  // 缓存开关只影响「是否新缓存」，不参与 loadPart 的身份，避免改设置导致当前歌重播
  const cacheSettingsRef = useRef({ autoCache: settings.autoCache, cacheLimitMb: settings.cacheLimitMb })
  const shuffledQueueRef = useRef<Track[]>([])
  const shuffleInsertionRef = useRef<{ anchorId?: string; trackIds: string[] } | null>(null)
  const currentIndexRef = useRef(restoredRef.current.currentIndex)
  const shouldAutoplayRef = useRef(Boolean(restoredRef.current.currentTrack && restoredRef.current.wasPlaying))
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const progressRef = useRef(progress)
  const durationRef = useRef(duration)
  const pendingSeekRef = useRef<number | null>(null)
  const sourceRef = useRef<TrackSource | null>(null)
  const partIndexRef = useRef(0)
  const partOffsetRef = useRef(0)
  const partRequestRef = useRef(0)
  const partLoadingRef = useRef(false)
  const nativeMediaSyncRef = useRef<{ key: string; position: number; playing: boolean; at: number } | null>(null)

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    toastTimerRef.current = setTimeout(() => setToast(null), 2000)
  }, [])

  /**
   * 创建播放内核并挂好监听。返回的 dispose 会把监听、解码器一起回收：
   * 切换 audio / video 内核时直接替换元素，不残留上一段源。
   */
  const createMedia = useCallback((kind: 'audio' | 'video') => {
    const media = kind === 'video' ? document.createElement('video') : new Audio()
    if (kind === 'video') {
      const video = media as HTMLVideoElement
      video.playsInline = true
      video.preload = 'auto'
      // 只出声不出画：移出可视区域且不参与布局。
      video.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none'
      document.body.appendChild(video)
    }
    // 移动端：APP 内音量恒为最大，用户用系统音量键调节（WebView 默认音量 1）
    media.volume = 1
    media.muted = false
    media.playbackRate = playbackRateRef.current
    media.preservesPitch = true
    // 仅调试 APK 暴露实际音频对象，供安卓端到端检查读取解码/缓冲/seek 状态。
    if ((window as any).Capacitor?.DEBUG) (window as any).__bilimusicAudio = media

    const onTimeUpdate = () => {
      if (!partLoadingRef.current && pendingSeekRef.current === null && !media.seeking) {
        setProgress(partOffsetRef.current + media.currentTime)
      }
    }
    const onDuration = () => {
      if (partLoadingRef.current) return
      const parts = sourceRef.current?.parts
      const nextDuration = parts ? timelineDuration(parts) : media.duration
      if (Number.isFinite(nextDuration) && nextDuration > 0) {
        durationRef.current = nextDuration
        setDuration(nextDuration)
      }
    }
    const onSeekReady = () => {
      if (partLoadingRef.current || pendingSeekRef.current === null || media.seeking || media.readyState < 2) return
      pendingSeekRef.current = null
      setProgress(partOffsetRef.current + media.currentTime)
      // 远端 Range 数据就绪后再检查续播；以最新播放意图为准，尊重等待期间的暂停。
      if (shouldAutoplayRef.current && media.paused) {
        void media.play().catch(() => {
          if (audioRef.current === media && shouldAutoplayRef.current) {
            setIsPlaying(false)
            showToast('跳转后播放失败，请点击播放重试')
          }
        })
      }
    }
    const onEnded = () => handleTrackEndRef.current()
    // 淡入从真正出声那一刻起算，避免把加载耗时算进渐强时间
    const onPlaying = () => {
      if (!fadeInPendingRef.current) return
      fadeInPendingRef.current = false
      if (!transitionRef.current.enabled) return
      fadeInStartedAtRef.current = Date.now()
      transitionFactorRef.current = 0
      applyVolume()
    }
    const onError = () => {
      if (partLoadingRef.current) return
      console.error('[BiliMusic audio error]', media.error?.code, media.error?.message,
        { readyState: media.readyState, networkState: media.networkState, currentTime: media.currentTime })
      recordPlaybackError({
        stage: 'media',
        track: sourceRef.current?.title || sourceRef.current?.bvid || '',
        message: `mediaError=${media.error?.code ?? '-'} ${media.error?.message || ''} | readyState=${media.readyState} networkState=${media.networkState}`,
        hidden: document.visibilityState !== 'visible',
      })
      pendingSeekRef.current = null
      setLoadingAudio(false)
      setIsPlaying(false)
      showToast('音频连接或解码失败，请重试或切换网络')
    }

    media.addEventListener('timeupdate', onTimeUpdate)
    media.addEventListener('loadedmetadata', onDuration)
    media.addEventListener('durationchange', onDuration)
    media.addEventListener('seeked', onSeekReady)
    media.addEventListener('canplay', onSeekReady)
    media.addEventListener('ended', onEnded)
    media.addEventListener('playing', onPlaying)
    media.addEventListener('error', onError)

    const dispose = () => {
      media.removeEventListener('timeupdate', onTimeUpdate)
      media.removeEventListener('loadedmetadata', onDuration)
      media.removeEventListener('durationchange', onDuration)
      media.removeEventListener('seeked', onSeekReady)
      media.removeEventListener('canplay', onSeekReady)
      media.removeEventListener('ended', onEnded)
      media.removeEventListener('playing', onPlaying)
      media.removeEventListener('error', onError)
      media.pause()
      media.removeAttribute('src')
      media.load() // 让 WebView 释放解码器，否则切内核后旧流仍在缓冲
      if (kind === 'video') media.remove()
    }
    return { media, dispose }
  }, [showToast])

  // 初始化播放内核（默认 <audio>，遇到 MP4 合一流才换成 <video>）
  useEffect(() => {
    const { media, dispose } = createMedia('audio')
    audioRef.current = media
    mediaKindRef.current = 'audio'
    disposeMediaRef.current = dispose
    return () => {
      dispose()
      if (audioRef.current === media) audioRef.current = null
      disposeMediaRef.current = null
    }
  }, [createMedia])

  /**
   * 按音源类型切换播放内核。同类复用现有元素，避免每次切歌都重建；
   * 跨类替换时把上一段源彻底销毁，重建后按当前音量状态恢复。
   */
  const ensureMedia = useCallback((container: 'audio' | 'video' | undefined, force = false) => {
    const kind: 'audio' | 'video' = container === 'video' ? 'video' : 'audio'
    const current = audioRef.current
    if (current && mediaKindRef.current === kind && !force) return current
    disposeMediaRef.current?.()
    const { media, dispose } = createMedia(kind)
    audioRef.current = media
    mediaKindRef.current = kind
    disposeMediaRef.current = dispose
    const settings = volumeStateRef.current
    if (IS_MOBILE) {
      media.volume = 1
      media.muted = false
    } else {
      media.volume = settings.volume / 100
      media.muted = settings.isMuted
    }
    return media
  }, [createMedia])

  /** 按基准音量与各渐变系数统一写入播放内核（移动端基准恒为最大音量） */
  const applyVolume = useCallback(() => {
    const media = audioRef.current
    if (!media) return
    const { volume: v, isMuted: m } = volumeStateRef.current
    const base = IS_MOBILE ? 1 : v / 100
    const factor = Math.min(1, Math.max(0, sleepFactorRef.current * transitionFactorRef.current))
    media.volume = base * factor
    media.muted = IS_MOBILE ? false : m
  }, [])

  // volume 同步到播放内核（移动端恒最大，不响应音量状态）
  useEffect(() => {
    volumeStateRef.current = { volume, isMuted }
    applyVolume()
    if (!IS_MOBILE) localStorage.setItem('bilimusic_volume', String(volume))
  }, [volume, isMuted, applyVolume])

  const setSleepTimer = useCallback((minutes: number | null) => {
    if (minutes === null || minutes <= 0) {
      sleepEndsAtRef.current = null
      setSleepRemaining(null)
      sleepFactorRef.current = 1
      applyVolume()
      if (minutes === null) showToast('已取消定时播放')
      return
    }
    sleepEndsAtRef.current = Date.now() + minutes * 60_000
    setSleepRemaining(minutes * 60)
    showToast(`将在 ${minutes} 分钟后停止播放`)
  }, [applyVolume, showToast])

  const sleepActive = sleepRemaining !== null

  // 定时播放：到点前 20 秒音量线性降到 0，然后暂停并停掉前台服务
  useEffect(() => {
    if (!sleepActive) return
    const tick = () => {
      const endsAt = sleepEndsAtRef.current
      if (!endsAt) return
      const left = (endsAt - Date.now()) / 1000
      const media = audioRef.current
      if (left <= 0) {
        sleepEndsAtRef.current = null
        setSleepRemaining(null)
        shouldAutoplayRef.current = false
        media?.pause()
        sleepFactorRef.current = 1
        transitionFactorRef.current = 1
        fadeInPendingRef.current = false
        fadeInStartedAtRef.current = null
        applyVolume()
        setIsPlaying(false)
        void stopMediaService()
        showToast('定时播放已结束')
        return
      }
      setSleepRemaining(Math.ceil(left))
      sleepFactorRef.current = left < SLEEP_FADE_SECONDS ? Math.max(0, left / SLEEP_FADE_SECONDS) : 1
      applyVolume()
    }
    tick()
    const timer = setInterval(tick, 500)
    return () => clearInterval(timer)
  }, [sleepActive, applyVolume, showToast])

  // 歌曲过渡：结尾按剩余时间线性渐弱，换歌后按时间戳线性渐强
  useEffect(() => {
    transitionRef.current = { enabled: settings.transitionFade, seconds: settings.transitionSeconds }
    if (!settings.transitionFade) {
      transitionFactorRef.current = 1
      fadeInPendingRef.current = false
      fadeInStartedAtRef.current = null
      applyVolume()
      return
    }
    const seconds = Math.max(1, settings.transitionSeconds)
    const tick = () => {
      const media = audioRef.current
      if (!media || partLoadingRef.current) return
      // 渐强：按时间戳推进，后台定时器被降频也不会漂移
      if (fadeInStartedAtRef.current !== null) {
        const passed = (Date.now() - fadeInStartedAtRef.current) / 1000
        if (passed >= seconds || media.paused) {
          fadeInStartedAtRef.current = null
          transitionFactorRef.current = 1
        } else {
          transitionFactorRef.current = Math.max(0, passed / seconds)
        }
        applyVolume()
        return
      }
      if (media.paused || fadeInPendingRef.current) return
      const remaining = media.duration - media.currentTime
      if (Number.isFinite(remaining) && remaining <= seconds) {
        transitionFactorRef.current = Math.max(0, remaining / seconds)
        applyVolume()
      } else if (transitionFactorRef.current !== 1) {
        // 用户把进度拖回前面：恢复音量
        transitionFactorRef.current = 1
        applyVolume()
      }
    }
    const timer = setInterval(tick, 200)
    return () => clearInterval(timer)
  }, [settings.transitionFade, settings.transitionSeconds, applyVolume])

  // 音效：开关与增益同步；由关转开时，当前元素若是无 CORS 加载的，只能重建内核重新加载
  useEffect(() => {
    const wasEnabled = fxEnabledRef.current
    fxEnabledRef.current = settings.fxEnabled
    setFxEnabled(settings.fxEnabled)
    setFxGains(settings.eqBands)
    setFxBoost(settings.boostDb)
    if (!settings.fxEnabled) return
    resumeFx()
    if (!wasEnabled) {
      const media = audioRef.current
      if (media && media.src && !fxAttached(media) && currentTrack) {
        fxRebuildRef.current = true
        setPlaybackRequest(request => request + 1)
        showToast('正在以音效模式重新加载当前歌曲')
      }
    }
  }, [settings.fxEnabled, settings.eqBands, settings.boostDb, currentTrack?.id, showToast])

  // 后台 WebView 会把 AudioContext 挂起，播放期间持续唤回，否则会「进度在走但没声」
  useEffect(() => {
    if (!isPlaying || !settings.fxEnabled) return
    resumeFx()
    const timer = setInterval(resumeFx, 2000)
    return () => clearInterval(timer)
  }, [isPlaying, settings.fxEnabled])

  useEffect(() => {
    if (!settings.fxEnabled) return
    const wake = () => resumeFx()
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('focus', wake)
    return () => {
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('focus', wake)
    }
  }, [settings.fxEnabled])

  // 倍速：直接落在播放内核上，换歌时由 createMedia 套用同一个值
  useEffect(() => {
    playbackRateRef.current = settings.playbackRate
    const media = audioRef.current
    if (!media) return
    media.playbackRate = settings.playbackRate
    media.preservesPitch = true
  }, [settings.playbackRate])

  useEffect(() => {
    progressRef.current = progress
  }, [progress])

  useEffect(() => {
    durationRef.current = duration
  }, [duration])

  useEffect(() => {
    cacheSettingsRef.current = { autoCache: settings.autoCache, cacheLimitMb: settings.cacheLimitMb }
  }, [settings.autoCache, settings.cacheLimitMb])

  // 合集内换分 P：全局进度不变，音频元素只接收目标分 P 的局部时间。
  // 请求序号防止快速连续跳转、切歌后旧请求覆盖最新音源。
  const loadPart = useCallback(async (partIndex: number, partProgress: number, initialSource?: PartAudioSource) => {
    const source = sourceRef.current
    if (!source || !audioRef.current) return
    const request = ++partRequestRef.current
    const parts = source.parts
    const offset = parts ? timelineDuration(parts.slice(0, partIndex)) : 0
    const isCurrent = () => request === partRequestRef.current && sourceRef.current === source
    partLoadingRef.current = true
    pendingSeekRef.current = offset + partProgress
    setProgress(offset + partProgress)
    setLoadingAudio(true)
    audioRef.current.pause()
    let audio = audioRef.current
    try {
      const cid = parts?.[partIndex].cid ?? source.cid
      const cacheId = String(cid)
      // 用户下载的本地文件优先（不会被容量淘汰），其次是自动缓存，最后才走在线音源
      let partSource = source.localParts?.[cid]
      if (!partSource && (await cachedIds()).has(cacheId)) {
        partSource = {
          audioUrl: cacheUrl(cacheId),
          duration: parts?.[partIndex].duration || source.duration,
          audioQuality: 0,
          audioMimeType: 'audio/mp4',
          container: 'audio',
        }
        void touchCached(cacheId)
      }
      partSource = partSource || initialSource || await extractAudioPart(source.bvid, cid)
      if (!isCurrent()) return
      partIndexRef.current = partIndex
      partOffsetRef.current = offset
      // MP4 合一流要交给 <video>，必要时在这里换内核；开启音效且当前元素没带 CORS 时强制重建。
      const forceRebuild = fxRebuildRef.current
      fxRebuildRef.current = false
      audio = ensureMedia(partSource.container, forceRebuild)
      // 音效走 Web Audio：本地音源（缓存/下载）直接接链路；远端音源还必须带 crossOrigin，
      // 否则拿到的是静音。关闭音效时一律不接，保持原来的直出行为。
      if (fxEnabledRef.current) {
        if (needsCors(partSource.audioUrl)) {
          try { audio.crossOrigin = 'anonymous' } catch { /* 个别内核不支持则保持原样 */ }
        } else {
          try { audio.crossOrigin = null } catch { /* ignore */ }
        }
        attachMedia(audio)
      } else {
        try { audio.crossOrigin = null } catch { /* ignore */ }
      }
      // 换源属于「歌曲过渡」的场景：重置上一首的淡出残留，并预约淡入
      transitionFactorRef.current = 1
      fadeInStartedAtRef.current = null
      fadeInPendingRef.current = transitionRef.current.enabled
      applyVolume()
      audio.src = partSource.audioUrl
      audio.currentTime = Math.min(Math.max(partProgress, 0), partSource.duration || partProgress)
      // 边听边存；本地来源（下载 / 已缓存）不再重复入队，MP4 合流体积太大也不缓存
      const cacheSettings = cacheSettingsRef.current
      if (cacheSettings.autoCache && partSource.container !== 'video'
        && !partSource.audioUrl.startsWith('https://localhost/')) {
        void enqueueCache(cacheId, partSource.audioUrl, partSource.audioMimeType,
          cacheLimitBytes(cacheSettings.cacheLimitMb))
      }
      partLoadingRef.current = false
      if (shouldAutoplayRef.current) {
        await audio.play()
        if (isCurrent()) setIsPlaying(shouldAutoplayRef.current && !audio.paused)
      } else {
        setIsPlaying(false)
      }
    } catch (error) {
      if (isCurrent()) {
        console.error('[BiliMusic part load failed]', error instanceof Error ? `${error.name}: ${error.message}` : String(error),
          { partIndex, partProgress, mediaError: audio.error?.code, readyState: audio.readyState, networkState: audio.networkState })
        recordPlaybackError({
          stage: 'part',
          track: source.title || source.bvid,
          message: `${error instanceof Error ? `${error.name}: ${error.message}` : String(error)} | mediaError=${audio.error?.code ?? '-'} readyState=${audio.readyState}`,
          hidden: document.visibilityState !== 'visible',
        })
        pendingSeekRef.current = null
        // 等待期间用户主动暂停会取消 play()，这不属于加载失败。
        if (shouldAutoplayRef.current || partLoadingRef.current || audio.error) {
          setIsPlaying(false)
          // 音源解析阶段的错误本身已经可读（如「该视频没有音轨」），直接透出，
          // 否则用户只能看到「加载失败」，无法分辨是真的没音轨还是网络问题
          const reason = error instanceof Error && error.message ? error.message : ''
          showToast(reason && reason.length <= 24 ? reason : '音频加载失败，请重试')
        }
        setProgress(partOffsetRef.current + audio.currentTime)
      }
    } finally {
      if (isCurrent()) {
        partLoadingRef.current = false
        setLoadingAudio(false)
      }
    }
  }, [ensureMedia, showToast])

  const handleTrackEnd = useCallback(() => {
    if (partLoadingRef.current) return
    const parts = sourceRef.current?.parts
    if (parts && partIndexRef.current + 1 < parts.length) {
      void loadPart(partIndexRef.current + 1, 0)
      return
    }
    const displayQueue = isShuffled ? shuffledQueueRef.current : queue
    if (!settings.autoPlay && repeatMode !== 'one') {
      setIsPlaying(false)
      return
    }
    if (displayQueue.length === 0) {
      setIsPlaying(false)
      return
    }

    switch (repeatMode) {
      case 'one':
        if (parts) {
          shouldAutoplayRef.current = true
          void loadPart(0, 0)
          return
        }
        if (audioRef.current) {
          audioRef.current.currentTime = 0
          shouldAutoplayRef.current = true
          audioRef.current.play().catch(() => {})
        }
        return
      case 'all': {
        const nextIdx = currentIndexRef.current + 1 >= displayQueue.length
          ? 0 : currentIndexRef.current + 1
        currentIndexRef.current = nextIdx
        shouldAutoplayRef.current = true
        setCurrentTrack(displayQueue[nextIdx])
        setPlaybackRequest(request => request + 1)
        setProgress(0)
        setIsPlaying(true)
        return
      }
      default: {
        const nextIdx = currentIndexRef.current + 1
        if (nextIdx >= displayQueue.length) {
          setIsPlaying(false)
          return
        }
        currentIndexRef.current = nextIdx
        shouldAutoplayRef.current = true
        setCurrentTrack(displayQueue[nextIdx])
        setPlaybackRequest(request => request + 1)
        setProgress(0)
        setIsPlaying(true)
      }
    }
  }, [isShuffled, queue, repeatMode, settings.autoPlay, loadPart])

  // 当 currentTrack 变化时加载并播放音频
  useEffect(() => {
    if (!currentTrack || !audioRef.current) return

    let cancelled = false
    const audio = audioRef.current
    ++partRequestRef.current
    sourceRef.current = null
    partIndexRef.current = 0
    partOffsetRef.current = 0
    partLoadingRef.current = true
    pendingSeekRef.current = null
    audio.pause()

    async function loadAndPlay() {
      setLoadingAudio(true)
      // 后台换歌时网络偶发失败很常见，失败先重试两次再放弃，避免播完一首就停
      for (let attempt = 0; ; attempt++) {
        try {
          await loadOnce()
          return
        } catch (error) {
          if (cancelled) return
          recordPlaybackError({
            stage: 'source',
            track: currentTrack?.title || currentTrack?.bvid || '',
            message: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
            hidden: document.visibilityState !== 'visible',
          })
          // 音效靠 crossOrigin 才能出声，个别 CDN 若不支持跨域会整首放不出来：
          // 第一次失败就自动关掉音效重建内核重试，宁可没有音效也不能没声音。
          if (attempt === 0 && fxEnabledRef.current && audioRef.current?.crossOrigin === 'anonymous') {
            fxEnabledRef.current = false
            fxRebuildRef.current = true
            setFxEnabled(false)
            setAppSettings({ fxEnabled: false })
            showToast('音源可能不支持音效，已自动关闭音效重试')
            await new Promise(resolve => setTimeout(resolve, 300))
            continue
          }
          if (attempt >= 2) {
            setIsPlaying(false)
            setLoadingAudio(false)
            partLoadingRef.current = false
            showToast(error instanceof Error ? error.message : '音频加载失败，请重试')
            return
          }
          await new Promise(resolve => setTimeout(resolve, attempt === 0 ? 800 : 2000))
        }
      }
    }

    async function loadOnce() {
      const fallback = currentTrack!.aid && currentTrack!.cid
        ? { aid: currentTrack!.aid, cid: currentTrack!.cid }
        : undefined
      const source = await getDownloadedSource(currentTrack!.id)
        || await extractAudio(currentTrack!.bvid || currentTrack!.id, fallback)
      if (cancelled) return
      const targetProgress = progress > 0 ? progress : 0
      sourceRef.current = source
      durationRef.current = source.duration
      setDuration(source.duration)
      if (source.parts) {
        const position = locatePlaybackPosition(source.parts, targetProgress)
        await loadPart(position.partIndex, position.partProgress, position.partIndex === 0 ? source : undefined)
      } else {
        await loadPart(0, targetProgress, source)
      }
      if (cancelled) return

      // 更新封面（提取到的可能更高清）
      if (source.coverUrl) {
        setCurrentTrack(prev => prev ? { ...prev, coverUrl: source.coverUrl } : null)
      }
      // 记录最近播放
      addRecentTrack({ ...currentTrack!, coverUrl: source.coverUrl || currentTrack!.coverUrl })
    }

    loadAndPlay()
    return () => {
      cancelled = true
      ++partRequestRef.current
      sourceRef.current = null
      pendingSeekRef.current = null
      partLoadingRef.current = false
    }
  }, [currentTrack?.id, currentTrack?.bvid, loadPart, playbackRequest])

  // ended 由播放内核统一派发：内核可能在播放中重建，监听挂在元素上会丢。
  useEffect(() => {
    handleTrackEndRef.current = handleTrackEnd
  }, [handleTrackEnd])

  const play = useCallback((track: Track) => {
    shouldAutoplayRef.current = true
    setCurrentTrack(track)
    setPlaybackRequest(request => request + 1)
    setProgress(0)
    const displayQueue = isShuffled ? shuffledQueueRef.current : queue
    const idx = displayQueue.findIndex(t => t.id === track.id)
    currentIndexRef.current = idx >= 0 ? idx : 0
  }, [isShuffled, queue])

  const pause = useCallback(() => {
    shouldAutoplayRef.current = false
    audioRef.current?.pause()
    setIsPlaying(false)
  }, [])

  // 系统媒体命令是明确的播放/暂停，不能依据异步 UI 状态再做 toggle。
  const resume = useCallback(() => {
    if (!currentTrack) {
      if (queue[0]) play(queue[0])
      return
    }
    shouldAutoplayRef.current = true
    if (partLoadingRef.current) {
      setIsPlaying(true)
      return
    }
    const audio = audioRef.current
    // 合集全部结束后点播放，应重播整首，不能只重播最后一个分 P。
    if (audio?.ended && sourceRef.current?.parts) {
      void loadPart(0, 0)
      return
    }
    audio?.play().then(() => {
      if (audioRef.current === audio && shouldAutoplayRef.current && !audio.paused) setIsPlaying(true)
    }).catch(() => {
      if (audioRef.current === audio && shouldAutoplayRef.current && !partLoadingRef.current && audio.paused) setIsPlaying(false)
    })
  }, [currentTrack, loadPart, play, queue])

  const togglePlay = useCallback(() => {
    if (!currentTrack) { resume(); return }
    const audio = audioRef.current
    // play() 会先改变 paused，随后才兑现 Promise；快速按键不能依赖尚未更新的 UI 状态。
    const shouldPause = partLoadingRef.current
      ? shouldAutoplayRef.current
      : audio ? !audio.paused : shouldAutoplayRef.current
    if (shouldPause) {
      pause()
    } else {
      resume()
    }
  }, [currentTrack, pause, resume])

  const next = useCallback(() => {
    const displayQueue = isShuffled ? shuffledQueueRef.current : queue
    if (displayQueue.length === 0) return
    const nextIdx = currentIndexRef.current + 1 >= displayQueue.length
      ? 0 : currentIndexRef.current + 1
    currentIndexRef.current = nextIdx
    shouldAutoplayRef.current = true
    setCurrentTrack(displayQueue[nextIdx])
    setPlaybackRequest(request => request + 1)
    setProgress(0)
    setIsPlaying(true)
  }, [isShuffled, queue])

  const prev = useCallback(() => {
    const displayQueue = isShuffled ? shuffledQueueRef.current : queue
    if (displayQueue.length === 0) return
    const prevIdx = currentIndexRef.current - 1 < 0
      ? displayQueue.length - 1 : currentIndexRef.current - 1
    currentIndexRef.current = prevIdx
    shouldAutoplayRef.current = true
    setCurrentTrack(displayQueue[prevIdx])
    setPlaybackRequest(request => request + 1)
    setProgress(0)
    setIsPlaying(true)
  }, [isShuffled, queue])

  // PlayerSlider 在松手时提交一次，避免拖动中反复中断长音频的 Range 请求。
  const handleSetProgress = useCallback((p: number) => {
    const audio = audioRef.current
    const source = sourceRef.current
    if (!audio || !source || !Number.isFinite(p)) return
    const parts = source.parts
    const max = parts ? timelineDuration(parts) : Number.isFinite(audio.duration) ? audio.duration : durationRef.current
    const target = max > 0 ? Math.min(Math.max(p, 0), max) : Math.max(p, 0)
    const position = parts ? locatePlaybackPosition(parts, target) : { partIndex: 0, partProgress: target }
    if (partLoadingRef.current || position.partIndex !== partIndexRef.current) {
      void loadPart(position.partIndex, position.partProgress)
      return
    }
    pendingSeekRef.current = target
    try {
      audio.currentTime = position.partProgress
      setProgress(target)
      // 保留用户手势内的播放请求；seeked/canplay 会在数据就绪后补偿续播。
      if (shouldAutoplayRef.current) void audio.play().catch(() => {})
    } catch {
      pendingSeekRef.current = null
      showToast('暂时无法跳转，请稍后重试')
    }
  }, [showToast, loadPart])

  const handleSetVolume = useCallback((v: number) => {
    setVolumeState(v)
  }, [])

  const setPlaybackRate = useCallback((rate: number) => {
    setAppSettings({ playbackRate: rate })
  }, [setAppSettings])

  const addTracksToQueue = useCallback((tracks: Track[]) => {
    if (!tracks.length) return
    const favoriteIds = new Set(loadFavoriteTracks().map(track => track.id))
    setQueue(prev => {
      const existingIds = new Set(prev.map(track => track.id))
      const added: Track[] = []
      for (const track of tracks) {
        if (existingIds.has(track.id)) continue
        existingIds.add(track.id)
        added.push({ ...track, isLiked: favoriteIds.has(track.id) })
      }
      return added.length ? [...prev, ...added] : prev
    })
    const hasNewTracks = tracks.some(track => !queue.some(item => item.id === track.id))
    showToast(hasNewTracks ? '已加入播放队列' : '歌曲已在播放队列中')
  }, [queue, showToast])

  const addToQueue = useCallback((track: Track) => addTracksToQueue([track]), [addTracksToQueue])

  // 队列变更后把 currentIndexRef 重新对齐到当前曲目（避免 next/prev 错位）
  const resyncIndex = useCallback((nextQueue: Track[]) => {
    const curId = currentTrack?.id
    if (curId) currentIndexRef.current = nextQueue.findIndex(t => t.id === curId)
  }, [currentTrack])

  const removeFromQueue = useCallback((trackId: string) => {
    setQueue(prev => {
      const next = prev.filter(t => t.id !== trackId)
      resyncIndex(next)
      return next
    })
  }, [resyncIndex])

  const removeMultipleFromQueue = useCallback((trackIds: string[]) => {
    const idSet = new Set(trackIds)
    setQueue(prev => {
      const next = prev.filter(t => !idSet.has(t.id))
      resyncIndex(next)
      return next
    })
  }, [resyncIndex])

  // 调整顺序：把 fromIndex 的曲目移动到 toIndex
  const moveInQueue = useCallback((fromIndex: number, toIndex: number) => {
    setQueue(prev => {
      if (
        fromIndex === toIndex ||
        fromIndex < 0 || fromIndex >= prev.length ||
        toIndex < 0 || toIndex >= prev.length
      ) return prev
      const next = [...prev]
      const [moved] = next.splice(fromIndex, 1)
      next.splice(toIndex, 0, moved)
      resyncIndex(next)
      return next
    })
  }, [resyncIndex])

  // 立即播放：把曲目置于队列首位并播放（点击歌曲的默认行为）
  const playNow = useCallback((track: Track) => {
    shouldAutoplayRef.current = true
    setQueue(prev => [track, ...prev.filter(t => t.id !== track.id)])
    setCurrentTrack(track)
    setPlaybackRequest(request => request + 1)
    setProgress(0)
    currentIndexRef.current = 0
    setIsPlaying(true)
  }, [])

  const playTracksNext = useCallback((tracks: Track[]) => {
    const anchorId = currentTrack?.id
    const likedIds = new Set(loadFavoriteTracks().map(track => track.id))
    const incoming = new Map<string, Track>()
    for (const track of tracks) {
      if (track.id === anchorId || incoming.has(track.id)) continue
      incoming.set(track.id, { ...track, isLiked: likedIds.has(track.id) })
    }
    const selected = [...incoming.values()]
    if (!selected.length) {
      showToast('所选歌曲已在播放')
      return
    }
    shuffleInsertionRef.current = { anchorId, trackIds: [...incoming.keys()] }
    setQueue(prev => insertTracksAfter(prev, selected, anchorId))
    showToast(`已安排 ${selected.length} 首接下来播放`)
  }, [currentTrack?.id, showToast])

  // 单曲“下一首”在空闲时保留原先的立即播放行为。
  const playNext = useCallback((track: Track) => {
    if (track.id === currentTrack?.id) return
    if (!currentTrack) { playNow(track); return }
    playTracksNext([track])
  }, [currentTrack, playNow, playTracksNext])

  const clearQueue = useCallback(() => {
    shouldAutoplayRef.current = false
    setQueue([])
    setCurrentTrack(null)
    setIsPlaying(false)
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.src = ''
    }
  }, [])

  const toggleLike = useCallback((trackId: string) => {
    const track = queue.find(t => t.id === trackId) || (currentTrack?.id === trackId ? currentTrack : null)
    if (track) {
      toggleFavoriteTrack(track)
    }
  }, [queue, currentTrack])

  useEffect(() => {
    const syncFavorites = () => {
      const ids = new Set(loadFavoriteTracks().map(track => track.id))
      const sync = (track: Track) => Boolean(track.isLiked) === ids.has(track.id) ? track : { ...track, isLiked: ids.has(track.id) }
      setCurrentTrack(track => track ? sync(track) : null)
      setQueue(tracks => {
        const next = tracks.map(sync)
        return next.some((track, index) => track !== tracks[index]) ? next : tracks
      })
    }
    syncFavorites()
    window.addEventListener(FAVORITES_CHANGED_EVENT, syncFavorites)
    return () => window.removeEventListener(FAVORITES_CHANGED_EVENT, syncFavorites)
  }, [currentTrack?.id, playbackRequest])

  const playAll = useCallback((tracks: Track[]) => {
    if (tracks.length === 0) return
    const favoriteIds = new Set(loadFavoriteTracks().map(track => track.id))
    const seen = new Set<string>()
    const synced: Track[] = []
    for (const track of tracks) {
      if (seen.has(track.id)) continue
      seen.add(track.id)
      synced.push({ ...track, isLiked: favoriteIds.has(track.id) })
    }
    shuffleInsertionRef.current = null
    shuffledQueueRef.current = [synced[0]]
    setQueue(synced)
    shouldAutoplayRef.current = true
    setCurrentTrack(synced[0])
    setPlaybackRequest(request => request + 1)
    currentIndexRef.current = 0
    setProgress(0)
    setIsPlaying(true)
  }, [])

  const playFromQueue = useCallback((index: number) => {
    const displayQueue = isShuffled ? shuffledQueueRef.current : queue
    if (index < 0 || index >= displayQueue.length) return
    currentIndexRef.current = index
    shouldAutoplayRef.current = true
    setCurrentTrack(displayQueue[index])
    setPlaybackRequest(request => request + 1)
    setProgress(0)
    setIsPlaying(true)
  }, [isShuffled, queue])

  // 保留已排好的随机顺序。追加、收藏或删除歌曲时，不打散已安排的下一首。
  useEffect(() => {
    const placement = shuffleInsertionRef.current
    shuffleInsertionRef.current = null
    if (!isShuffled) {
      shuffledQueueRef.current = []
      return
    }
    const tracksById = new Map(queue.map(track => [track.id, track]))
    const remaining = new Map(tracksById)
    const ordered = shuffledQueueRef.current.flatMap(track => {
      const latest = remaining.get(track.id)
      remaining.delete(track.id)
      return latest ? [latest] : []
    })
    ordered.push(...shuffleArray([...remaining.values()]))
    const scheduled = placement?.trackIds.flatMap(id => {
      const track = tracksById.get(id)
      return track ? [track] : []
    })
    shuffledQueueRef.current = scheduled?.length ? insertTracksAfter(ordered, scheduled, placement?.anchorId) : ordered
  }, [queue, isShuffled])

  useEffect(() => {
    if (!currentTrack) {
      currentIndexRef.current = -1
      return
    }
    const displayQueue = isShuffled ? shuffledQueueRef.current : queue
    currentIndexRef.current = displayQueue.findIndex(track => track.id === currentTrack.id)
  }, [currentTrack?.id, isShuffled, queue])

  useEffect(() => {
    try {
      const state: PersistedPlayerState = {
        currentTrack,
        queue,
        progress,
        duration,
        volume,
        isMuted,
        repeatMode,
        isShuffled,
        wasPlaying: isPlaying,
        currentIndex: currentIndexRef.current,
      }
      localStorage.setItem(PLAYER_STATE_KEY, JSON.stringify(state))
    } catch {
      // ignore persistence failures
    }
  }, [currentTrack, duration, isMuted, isPlaying, isShuffled, progress, queue, repeatMode, volume])

  useEffect(() => {
    const pushTrayState = () => window.electronAPI?.updateTrayPlayerState?.({
      hasTrack: Boolean(currentTrack),
      title: currentTrack?.title || '未在播放',
      artist: currentTrack?.artist || '搜索并播放音乐',
      coverUrl: currentTrack?.coverUrl || '',
      isPlaying,
      queueLength: queue.length,
      theme: document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
    })
    pushTrayState()
    // 主题切换时重新推送，使托盘面板跟随浅色/深色
    const observer = new MutationObserver(pushTrayState)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [currentTrack?.artist, currentTrack?.coverUrl, currentTrack?.id, currentTrack?.title, isPlaying, queue.length])

  useEffect(() => {
    if (!currentTrack) {
      nativeMediaSyncRef.current = null
      void stopMediaService()
      return
    }
    const now = Date.now()
    const key = JSON.stringify([currentTrack.id, currentTrack.title, currentTrack.artist, currentTrack.coverUrl, duration])
    const last = nativeMediaSyncRef.current
    const elapsed = last ? (now - last.at) / 1000 : 0
    const expectedPosition = last ? last.position + (last.playing ? elapsed : 0) : 0
    const positionChanged = Math.abs(progress - expectedPosition) >= (isPlaying ? 1.5 : 0.01)
    // 系统按播放速度推进进度；常规同步最多每秒一次，跳转/暂停/换封面立即同步。
    if (last && last.key === key && last.playing === isPlaying
      && (!isPlaying || elapsed < 1) && !positionChanged) return
    nativeMediaSyncRef.current = { key, position: progress, playing: isPlaying, at: now }
    void syncMediaState({
      title: currentTrack.title,
      artist: currentTrack.artist,
      coverUrl: currentTrack.coverUrl,
      playing: isPlaying,
      position: progress,
      duration,
    })
  }, [currentTrack?.artist, currentTrack?.coverUrl, currentTrack?.id, currentTrack?.title, duration, isPlaying, progress])

  useEffect(() => onMediaSeek(handleSetProgress), [handleSetProgress])

  useEffect(() => {
    // Android 通知栏/锁屏控制命令（与 Electron 托盘命令同级）
    return onMediaCommand((command) => {
      if (command === 'play') resume()
      if (command === 'pause') pause()
      if (command === 'next') next()
      if (command === 'prev') prev()
    })
  }, [next, pause, prev, resume])

  useEffect(() => {
    return window.electronAPI?.onTrayPlayerCommand?.((command) => {
      if (command === 'toggle-play') togglePlay()
      if (command === 'next') next()
      if (command === 'prev') prev()
    })
  }, [next, prev, togglePlay])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((!currentTrack && !queue.length) || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey
        || event.code !== 'Space' || shouldIgnoreSpaceShortcut(event.target)) return
      event.preventDefault()
      if (!event.repeat) togglePlay()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [currentTrack, queue.length, togglePlay])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return

    setMediaSessionAction('play', resume)
    setMediaSessionAction('pause', pause)
    setMediaSessionAction('stop', pause)
    setMediaSessionAction('nexttrack', next)
    setMediaSessionAction('previoustrack', prev)
    setMediaSessionAction('seekbackward', (details) => {
      const step = details.seekOffset || 10
      handleSetProgress(Math.max(0, progressRef.current - step))
    })
    setMediaSessionAction('seekforward', (details) => {
      const step = details.seekOffset || 10
      const nextProgress = durationRef.current > 0
        ? Math.min(durationRef.current, progressRef.current + step)
        : progressRef.current + step
      handleSetProgress(nextProgress)
    })
    setMediaSessionAction('seekto', (details) => {
      if (typeof details.seekTime === 'number') handleSetProgress(Math.max(0, details.seekTime))
    })

    return () => clearMediaSessionActions([
      'play',
      'pause',
      'stop',
      'nexttrack',
      'previoustrack',
      'seekbackward',
      'seekforward',
      'seekto',
    ])
  }, [handleSetProgress, next, pause, prev, resume])

  useEffect(() => {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return

    if (!currentTrack) {
      navigator.mediaSession.metadata = null
      navigator.mediaSession.playbackState = 'none'
      return
    }

    const artwork = currentTrack.coverUrl
      ? [{ src: currentTrack.coverUrl, sizes: '512x512', type: getArtworkType(currentTrack.coverUrl) }]
      : undefined

    navigator.mediaSession.metadata = new MediaMetadata({
      title: currentTrack.title || '未命名歌曲',
      artist: currentTrack.artist || 'BiliMusic',
      album: 'BiliMusic',
      artwork,
    })
  }, [currentTrack?.artist, currentTrack?.coverUrl, currentTrack?.id, currentTrack?.title])

  useEffect(() => {
    if (!('mediaSession' in navigator)) return
    navigator.mediaSession.playbackState = currentTrack ? (isPlaying ? 'playing' : 'paused') : 'none'
  }, [currentTrack, isPlaying])

  useEffect(() => {
    if (!('mediaSession' in navigator) || !currentTrack || duration <= 0) return
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: 1,
        position: Math.min(Math.max(progress, 0), duration),
      })
    } catch {
      // Invalid transient durations/progress values should not affect playback.
    }
  }, [currentTrack, duration, progress])

  // 稳定的播放器值：进度（高频）不在其中，故进度跳动不会改变此引用，
  // usePlayer() 的消费者（列表行等）不会因每秒 4 次的进度更新而重渲染。
  const value = useMemo<PlayerContext>(() => ({
    currentTrack,
    isPlaying,
    volume,
    isMuted,
    repeatMode,
    isShuffled,
    queue,
    loadingAudio,
    playbackRate: settings.playbackRate,
    play,
    pause,
    togglePlay,
    next,
    prev,
    setVolume: handleSetVolume,
    setIsMuted,
    setRepeatMode,
    setIsShuffled,
    addToQueue,
    addTracksToQueue,
    removeFromQueue,
    removeMultipleFromQueue,
    moveInQueue,
    playNow,
    playNext,
    playTracksNext,
    clearQueue,
    toggleLike,
    playAll,
    playFromQueue,
    showToast,
    sleepRemaining,
    setSleepTimer,
    setPlaybackRate,
  }), [
    currentTrack, isPlaying, volume, isMuted, repeatMode, isShuffled, queue, loadingAudio,
    settings.playbackRate,
    play, pause, togglePlay, next, prev, handleSetVolume, setIsMuted, setRepeatMode, setIsShuffled,
    addToQueue, addTracksToQueue, removeFromQueue, removeMultipleFromQueue, moveInQueue,
    playNow, playNext, playTracksNext, clearQueue, toggleLike, playAll, playFromQueue, showToast,
    sleepRemaining, setSleepTimer, setPlaybackRate,
  ])

  // 进度高频更新（timeupdate ~4Hz）独立成 context，仅 PlayerBar/NowPlaying 订阅
  const progressValue = useMemo<PlayerProgress>(() => ({
    progress,
    duration,
    setProgress: handleSetProgress,
  }), [progress, duration, handleSetProgress])

  return (
    <PlayerContext.Provider value={value}>
      <PlayerProgressContext.Provider value={progressValue}>
      {children}
      {toast && (
        <div
          style={{
            position: 'fixed',
            left: '50%',
            bottom: 96,
            transform: 'translateX(-50%)',
            zIndex: 80,
            padding: '8px 18px',
            borderRadius: 'var(--radius-full)',
            background: 'var(--glass-bg-heavy)',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            border: '1px solid var(--glass-border)',
            boxShadow: 'var(--shadow-lg)',
            color: 'var(--color-foreground)',
            fontSize: 13,
            fontFamily: 'var(--font-body)',
            pointerEvents: 'none',
            whiteSpace: 'nowrap',
          } as React.CSSProperties}
        >
          {toast}
        </div>
      )}
      </PlayerProgressContext.Provider>
    </PlayerContext.Provider>
  )
}

export function usePlayer(): PlayerContext {
  const ctx = useContext(PlayerContext)
  if (!ctx) throw new Error('usePlayer must be used within PlayerProvider')
  return ctx
}

export function usePlayerProgress(): PlayerProgress {
  const ctx = useContext(PlayerProgressContext)
  if (!ctx) throw new Error('usePlayerProgress must be used within PlayerProvider')
  return ctx
}
