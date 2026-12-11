import { useCallback, useEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { flushSync } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import {
  AudioWaveform,
  Check,
  Download,
  Ellipsis,
  ExternalLink,
  List,
  Loader2,
  Maximize2,
  MessageCircle,
  MessageSquareMore,
  Minimize2,
  Music,
  Pause,
  Play,
  RefreshCw,
  Search,
  ThumbsUp,
  Timer,
  Gauge,
} from 'lucide-react'
import { usePlayer, usePlayerProgress } from '@/contexts/PlayerContext'
import { useNowPlaying } from '@/contexts/NowPlayingContext'
import { useBackHandler } from '@/hooks/useBackHandler'
import { useAppSettings } from '@/hooks/useAppSettings'
import { useDownloadRecord } from '@/hooks/useDownloads'
import { useLyrics } from '@/hooks/useLyrics'
import { usePlaybackMode } from '@/hooks/usePlaybackMode'
import { isMobilePlatform } from '@/hooks/useIsMobile'
import { canDownload, startDownload } from '@/services/downloads'
import { getVideoComments, type VideoComment } from '@/services/api'
import LyricsView from '@/components/LyricsView'
import QueueList from '@/components/QueueList'
import { PlayPauseGlyph, SkipGlyph } from '@/components/PlayerTransportGlyphs'
import { ArtworkViewer } from '@/components/ArtworkViewer'
import { SfStar } from '@/components/SfStar'
import { CommentSkeleton, Range, Sheet, Spinner } from '@/components/bili/ui'
import { haptic } from '@/utils/haptics'
import { formatCount, formatDuration } from '@/utils/format'
import type { LyricCandidate } from '@/services/lyrics'
import type { AppSettings, Track } from '@/types'

const commentPageSize = 20

export default function NowPlaying() {
  const navigate = useNavigate()
  const player = usePlayer()
  const { progress, duration: liveDuration, setProgress } = usePlayerProgress()
  const { expanded, tab, close } = useNowPlaying()
  const { settings, setAppSettings } = useAppSettings()
  const track = player.currentTrack
  const panelRef = useRef<HTMLDivElement>(null)
  // 歌词随播放页一起取：封面态也可能立刻切歌词，不能等设置开关
  const lyrics = useLyrics(track, expanded)
  const duration = liveDuration || track?.duration || 0
  const mobile = isMobilePlatform()
  const mode = usePlaybackMode()

  const [lyricsOpen, setLyricsOpen] = useState(settings.showLyrics)
  const [queuePage, setQueuePage] = useState(false)
  const [qualityOpen, setQualityOpen] = useState(false)
  // 歌词态双击收起 / 展开播放控件（MeiloX 歌词页控件可隐藏，让歌词占满）
  const [lyricsQuiet, setLyricsQuiet] = useState(false)
  const qualityRef = useRef<HTMLSpanElement | null>(null)
  // MeiloX PlayerLyricsControlsAutoHide：歌词态播放中 5 秒无操作自动收起控件（音质浮层打开时不收）
  useEffect(() => {
    if (!lyricsOpen || queuePage || lyricsQuiet || !player.isPlaying || qualityOpen) return
    const timer = setTimeout(() => setLyricsQuiet(true), 5000)
    return () => clearTimeout(timer)
  }, [lyricsOpen, queuePage, lyricsQuiet, player.isPlaying, qualityOpen])
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [sleepOpen, setSleepOpen] = useState(false)
  const [rateOpen, setRateOpen] = useState(false)
  const [sleepMinutes, setSleepMinutes] = useState(30)
  const [lyricSearchTick, setLyricSearchTick] = useState(0)
  const [fullscreen, setFullscreen] = useState(false)
  const [commentsStatus, setCommentsStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [comments, setComments] = useState<VideoComment[]>([])
  const [commentsPage, setCommentsPage] = useState(1)
  const [commentsTotal, setCommentsTotal] = useState(0)
  const [commentsError, setCommentsError] = useState('')
  const [commentsLoadingMore, setCommentsLoadingMore] = useState(false)
  const [seeking, setSeeking] = useState(false)
  const [ttOver, setTtOver] = useState(0)
  const [ttRest, setTtRest] = useState(true)
  const [coverZoom, setCoverZoom] = useState(false)
  const [prevClicks, setPrevClicks] = useState(0)
  const [nextClicks, setNextClicks] = useState(0)
  const [ttDuration, setTtDuration] = useState('13.5')
  const ttRef = useRef<HTMLHeadingElement>(null)

  // 封面共享元素：歌词开合时用 FLIP 让同一张封面在「大图 / 68px 小图」之间连续变形
  const coverRef = useRef<HTMLButtonElement>(null)
  const [coverFlipping, setCoverFlipping] = useState(false)

  // 共享元素用一层 fixed 飞行封面实现：布局瞬变后大图原地“飞”到新位置，
  // 像素始终按终点尺寸渲染，圆角连续，和 Apple Music 的封面收放一致。
  const flightRect = (rect: DOMRect) => ({
    left: rect.left, top: rect.top, width: rect.width, height: rect.height,
    radius: rect.width < 120 ? 10 : 12,
  })
  const trackRef = useRef(track)
  trackRef.current = track
  const [coverFlight, setCoverFlight] = useState<{ url: string; from: ReturnType<typeof flightRect>; to: ReturnType<typeof flightRect> } | null>(null)

  const flipCover = (mutate: () => void) => {
    const el = coverRef.current
    if (!el || coverFlight) { mutate(); return }
    const url = trackRef.current?.coverUrl
    const before = el.getBoundingClientRect()
    flushSync(() => { setCoverFlipping(true); mutate() })
    const after = el.getBoundingClientRect()
    if (!url || !before.width || !after.width) { setCoverFlipping(false); return }
    el.style.opacity = '0'
    setCoverFlight({ url, from: flightRect(before), to: flightRect(after) })
  }

  const flipCoverRef = useRef(flipCover)
  flipCoverRef.current = flipCover

  const endCoverFlight = () => {
    const el = coverRef.current
    if (el) el.style.opacity = ''
    setCoverFlight(null)
    setCoverFlipping(false)
  }

  // 长按封面 500ms 打开全屏看图（对齐 MeiloX onLongPress → FullScreenImageViewer）
  // 抬高到 window 层收尾：Android WebView 里 pointerup 有时被滚动手势吞掉，只在按钮上监听会一直等到定时器开看图
  const coverPress = useRef({ timer: 0, x: 0, y: 0, fired: false })
  const cancelCoverPress = useCallback(() => {
    if (coverPress.current.timer) {
      window.clearTimeout(coverPress.current.timer)
      coverPress.current.timer = 0
    }
    window.removeEventListener('pointerup', cancelCoverPress, true)
    window.removeEventListener('pointercancel', cancelCoverPress, true)
    window.removeEventListener('touchend', cancelCoverPress, true)
  }, [])
  const onCoverPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    coverPress.current.x = event.clientX
    coverPress.current.y = event.clientY
    coverPress.current.fired = false
    cancelCoverPress()
    if (!track?.coverUrl) return
    window.addEventListener('pointerup', cancelCoverPress, true)
    window.addEventListener('pointercancel', cancelCoverPress, true)
    window.addEventListener('touchend', cancelCoverPress, true)
    coverPress.current.timer = window.setTimeout(() => {
      coverPress.current.timer = 0
      coverPress.current.fired = true
      haptic('medium')
      setCoverZoom(true)
    }, 500)
  }
  const onCoverPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (!coverPress.current.timer) return
    if (Math.abs(event.clientX - coverPress.current.x) > 8 || Math.abs(event.clientY - coverPress.current.y) > 8) cancelCoverPress()
  }
  const onCoverClick = () => {
    if (coverPress.current.fired) { coverPress.current.fired = false; return }
    cancelCoverPress()
    showLyrics(!lyricsOpen)
  }

  // 下拉收起：跟手位移，超过阈值或快速下滑即关闭（歌词滚动 / 滑块 / 弹层不参与）
  const dragRef = useRef({ active: false, startY: 0, dy: 0, startTime: 0, moved: false })

  const onPanelPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const target = event.target as HTMLElement | null
    if (target?.closest('.bl-lyr__scroll, input, textarea, select, .bl-mask, .bl-sheet')) return
    const s = dragRef.current
    s.active = true
    s.startY = event.clientY
    s.dy = 0
    s.startTime = performance.now()
    s.moved = false
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }

  const onPanelPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const s = dragRef.current
    if (!s.active) return
    const raw = event.clientY - s.startY
    if (!s.moved) {
      if (raw < -6) { s.active = false; return }
      if (raw < 7) return
      s.moved = true
      if (panelRef.current) panelRef.current.style.transition = 'none'
    }
    s.dy = Math.max(0, raw)
    if (panelRef.current) panelRef.current.style.translate = `0 ${Math.round(s.dy * 0.9)}px`
  }

  const finishPanelDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const s = dragRef.current
    if (!s.active) return
    s.active = false
    const panel = panelRef.current
    if (!panel) return
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    const velocity = s.dy / Math.max(1, performance.now() - s.startTime)
    if (s.moved && (s.dy > 118 || velocity > 0.85)) {
      panel.style.transition = 'translate 0.22s ease-out'
      panel.style.translate = '0 100%'
      window.setTimeout(() => {
        if (panelRef.current) {
          panelRef.current.style.transition = 'none'
          panelRef.current.style.translate = '0 0px'
        }
        close()
      }, 170)
      return
    }
    panel.style.transition = 'translate 0.34s cubic-bezier(0.22, 0.9, 0.24, 1)'
    panel.style.translate = '0 0px'
  }

  const onPanelClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!dragRef.current.moved) return
    dragRef.current.moved = false
    event.preventDefault()
    event.stopPropagation()
  }

  // 长标题跑马灯：只在实际溢出时滚动，不溢出保持静态
  // 速度对齐 MeiloX/Apple Music：约 13.5 秒滚过一个视口宽度，起步前停 3 秒
  useEffect(() => {
    const el = ttRef.current
    if (!el) return
    const measure = () => {
      // 量内层 span：外层 h1 里的块级子元素不会把文字溢出算进 scrollWidth，直接量 h1 会一直得到 0
      const inner = el.firstElementChild as HTMLElement | null
      const textWidth = inner ? Math.max(inner.scrollWidth, inner.getBoundingClientRect().width) : 0
      const over = Math.max(0, Math.round(textWidth - el.clientWidth))
      setTtOver(over > 1 ? over : 0)
      if (over > 1 && el.clientWidth > 0) {
        const travel = 13.5 * (over + el.clientWidth + 44) / el.clientWidth
        setTtDuration(travel.toFixed(2))
      }
    }
    measure()
    // 起步停顿 3s（MeiloX initialDelayMillis）：这 3s 只留右端渐隐，首字保持完整
    setTtRest(true)
    const tRest = setTimeout(() => setTtRest(false), 3000)
    const t = setTimeout(measure, 120)
    window.addEventListener('resize', measure)
    return () => {
      clearTimeout(t)
      clearTimeout(tRest)
      window.removeEventListener('resize', measure)
    }
  }, [track?.title, expanded])

  // 打开定时面板时，滑块对齐到当前剩余时长（向上取整到分钟）
  useEffect(() => {
    if (!sleepOpen) return
    const left = player.sleepRemaining
    setSleepMinutes(left === null ? 30 : Math.min(SLEEP_MAX, Math.max(1, Math.ceil(left / 60))))
  }, [sleepOpen])

  // 返回键：队列整页先于播放页收起
  useBackHandler(() => { if (queuePage) showLyrics(false) ; setQueuePage(false) }, queuePage)

  useEffect(() => { if (!lyricsOpen || queuePage) setLyricsQuiet(false) }, [lyricsOpen, queuePage])

  useEffect(() => {
    if (!qualityOpen) return
    const onDown = (event: PointerEvent) => {
      if (!qualityRef.current?.contains(event.target as Node)) setQualityOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [qualityOpen])

  // 返回键：播放页内的弹层（更多 / 队列 / 评论）后注册先执行，这里兜底收起播放页
  useBackHandler(close, expanded)

  useEffect(() => {
    const panel = panelRef.current
    if (!expanded || !panel) return
    const trigger = document.activeElement
    panel.focus({ preventScroll: true })
    return () => {
      if (trigger instanceof HTMLElement && trigger.isConnected
        && (panel.contains(document.activeElement) || document.activeElement === document.body)) {
        trigger.focus({ preventScroll: true })
      }
    }
  }, [expanded, Boolean(track)])

  useEffect(() => {
    if (!expanded) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // 底部弹层打开时，Esc 交给弹层自己关闭
      if (document.querySelector('.bl-mask')) return
      close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [expanded, close])

  // 歌词开合：关闭时先让歌词层自己淡出，240ms 后再撤掉布局类，
  // 否则 .is-lyrics 一移除 display/尺寸同步生效，退出方向看不到任何动画。
  const lyricTimerRef = useRef<number | null>(null)
  const [lyricClosing, setLyricClosing] = useState(false)

  const showLyrics = useCallback((next: boolean) => {
    if (lyricTimerRef.current !== null) {
      window.clearTimeout(lyricTimerRef.current)
      lyricTimerRef.current = null
    }
    if (next) {
      flipCoverRef.current(() => {
        setQueuePage(false)
        setLyricClosing(false)
        setLyricsOpen(true)
      })
      return
    }
    setLyricClosing(true)
    lyricTimerRef.current = window.setTimeout(() => {
      flipCoverRef.current(() => {
        setLyricClosing(false)
        setLyricsOpen(false)
      })
      lyricTimerRef.current = null
    }, 200)
  }, [])

  useEffect(() => () => {
    if (lyricTimerRef.current !== null) window.clearTimeout(lyricTimerRef.current)
  }, [])

  useEffect(() => cancelCoverPress, [cancelCoverPress])

  // 打开播放页时按来源决定展示：迷你条信息区 → 歌词（跟随设置），队列/评论按钮 → 对应弹层
  useEffect(() => {
    if (!expanded) return
    if (tab === 'queue') {
      showLyrics(false)
      setQueuePage(true)
    } else if (tab === 'comments') {
      setCommentsOpen(true)
    } else {
      showLyrics(settings.showLyrics)
    }
  }, [expanded, tab, settings.showLyrics, showLyrics])

  useEffect(() => {
    const api = window.electronAPI
    if (!api) return
    api.isFullscreen?.().then(setFullscreen).catch(() => {})
    return api.onFullscreenChange?.(setFullscreen)
  }, [])

  useEffect(() => {
    const api = window.electronAPI
    if (api?.platform !== 'openharmony') return
    api.setWindowButtonVisibility?.(!expanded)
    return () => api.setWindowButtonVisibility?.(true)
  }, [expanded])

  const toggleFullscreen = () => {
    window.electronAPI?.toggleFullscreen?.()
    window.setTimeout(() => {
      window.electronAPI?.isFullscreen?.().then(setFullscreen).catch(() => {})
    }, 180)
  }

  const openArtistSpace = () => {
    if (!track?.artist.trim()) return
    close()
    navigate('/search', { state: { openArtist: track.artist } })
  }

  const openSourceVideo = () => {
    if (!track?.bvid) return
    if (window.electronAPI?.openExternal) {
      window.electronAPI.openExternal(`https://www.bilibili.com/video/${track.bvid}`)
    } else {
      window.open(`https://www.bilibili.com/video/${track.bvid}`, '_blank')
    }
  }

  // 更多菜单里的「搜索歌词」：先切到歌词，再让歌词面板弹出搜索
  const openLyricSearch = () => {
    setMoreOpen(false)
    showLyrics(true)
    setLyricSearchTick(value => value + 1)
  }

  const loadComments = useCallback(async (page = 1) => {
    if (!track?.bvid && !track?.aid) return
    if (page === 1) {
      setCommentsStatus('loading')
      setCommentsError('')
    } else {
      setCommentsLoadingMore(true)
    }

    try {
      const data = await getVideoComments({ bvid: track.bvid, aid: track.aid }, page, commentPageSize)
      setComments(prev => (page === 1 ? data.items : [...prev, ...data.items]))
      setCommentsTotal(data.total)
      setCommentsPage(page)
      setCommentsStatus('ready')
    } catch (error) {
      setCommentsError(error instanceof Error ? error.message : '评论加载失败')
      setCommentsStatus('error')
    } finally {
      setCommentsLoadingMore(false)
    }
  }, [track?.aid, track?.bvid])

  // 切歌后重置评论
  useEffect(() => {
    setCommentsStatus('idle')
    setComments([])
    setCommentsPage(1)
    setCommentsTotal(0)
    setCommentsError('')
    setCommentsLoadingMore(false)
  }, [track?.id])

  // 标题行要显示评论数，进播放页就取第一页
  useEffect(() => {
    if (expanded && commentsStatus === 'idle') void loadComments(1)
  }, [expanded, commentsStatus, loadComments])

  return (
    <AnimatePresence>
      {expanded && track && (
        <motion.div
          ref={panelRef}
          tabIndex={-1}
          role="region"
          aria-label="播放详情"
          key="now-playing"
          className={`bl-player ${(lyricsOpen || queuePage) ? 'is-lyrics' : ''} ${queuePage ? 'is-queue' : ''}${coverFlipping ? ' is-flipping' : ''}${lyricsQuiet && lyricsOpen && !queuePage ? ' is-quiet' : ''}${!player.isPlaying ? ' is-paused' : ''}`}
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', stiffness: 320, damping: 34 }}
          onClickCapture={onPanelClickCapture}
        >
          {track.coverUrl ? (
            <AnimatePresence initial={false}>
              {/* 切歌时背景交叉淡入（Apple Music / MeiloX：背景跟封面一起换，但不硬切） */}
              <motion.img
                key={track.coverUrl}
                className="bl-player__bg"
                src={track.coverUrl}
                alt=""
                aria-hidden
                draggable={false}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.65, ease: 'linear' }}
              />
            </AnimatePresence>
          ) : null}
          {/* MeiloX 背景是 shader 级 mesh（多色互相渗透流动）。这里用同一封面的三个色相分身在慢速反向漂移，叠出颜色渗透 */}
          {track.coverUrl ? (
            <AnimatePresence initial={false}>
              <motion.div
                key={track.coverUrl}
                className="bl-player__mesh"
                aria-hidden
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.65, ease: 'linear' }}
              >
                <img src={track.coverUrl} alt="" draggable={false} className="bl-player__mesh-a" />
                <img src={track.coverUrl} alt="" draggable={false} className="bl-player__mesh-b" />
                <img src={track.coverUrl} alt="" draggable={false} className="bl-player__mesh-c" />
              </motion.div>
            </AnimatePresence>
          ) : null}
          <div className="bl-player__veil" aria-hidden />

          <header
            className="bl-player__nav"
            onPointerDown={onPanelPointerDown}
            onPointerMove={onPanelPointerMove}
            onPointerUp={finishPanelDrag}
            onPointerCancel={finishPanelDrag}
          >
            <button
              type="button"
              className="bl-player__grab"
              onClick={close}
              aria-label="收起"
              title="收起 (Esc)"
            />
          </header>

          <div className="bl-player__head">
            <section
              className="bl-player__stage"
              onPointerDown={onPanelPointerDown}
              onPointerMove={onPanelPointerMove}
              onPointerUp={finishPanelDrag}
              onPointerCancel={finishPanelDrag}
            >
              <button
                type="button"
                ref={coverRef}
                className={`bl-player__coverbtn${!lyricsOpen && !player.isPlaying ? ' is-paused' : ''}`}
                onPointerDown={onCoverPointerDown}
                onPointerMove={onCoverPointerMove}
                onPointerCancel={cancelCoverPress}
                onContextMenu={(event) => event.preventDefault()}
                onClick={onCoverClick}
                aria-label={lyricsOpen ? '返回封面' : '查看歌词'}
                title={lyricsOpen ? '返回封面' : '查看歌词'}
              >
                {track.coverUrl
                  ? (
                    <AnimatePresence initial={false}>
                      <motion.img
                        key={track.coverUrl}
                        className="bl-player__cv"
                        src={track.coverUrl}
                        alt={track.title}
                        draggable={false}
                        initial={{ opacity: 0, scale: 0.92 }}
                        // 换曲交叉淡隐（MeiloX artworkTransition：fade 400ms + scaleIn 0.92）
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.92 }}
                        transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}
                      />
                    </AnimatePresence>
                  )
                  : <span className="bl-player__coverbtn-empty"><Music size={44} /></span>}
              </button>
            </section>

            <div
              className="bl-player__meta"
              onPointerDown={onPanelPointerDown}
              onPointerMove={onPanelPointerMove}
              onPointerUp={finishPanelDrag}
              onPointerCancel={finishPanelDrag}
            >
              <div className="bl-player__titlerow">
                <h1
                  ref={ttRef}
                  className={`bl-player__tt${ttOver > 0 ? ' is-scroll' : ''}${ttOver > 0 && ttRest ? ' is-rest' : ''}`}
                  onClick={() => showLyrics(true)}
                >
                  <span
                    className={ttOver > 0 ? 'is-marquee' : undefined}
                    style={ttOver > 0 ? ({ '--tt-dur': `${ttDuration}s` } as CSSProperties) : undefined}
                  >
                    {track.title}
                    {ttOver > 0 && (
                      <span className="bl-player__tt-dup" aria-hidden>{track.title}</span>
                    )}
                  </span>
                </h1>
                <div className="bl-player__acts">
                  <button
                    type="button"
                    className={`bl-player__actbtn ${track.isLiked ? 'is-on' : ''}`}
                    onClick={() => { haptic('medium'); player.toggleLike(track.id) }}
                    aria-label={track.isLiked ? '取消喜欢' : '喜欢'}
                    aria-pressed={Boolean(track.isLiked)}
                  >
                    <motion.span
                      style={{ display: 'inline-flex' }}
                      animate={track.isLiked ? { scale: [1, 1.3, 1] } : { scale: 1 }}
                      transition={{ duration: 0.5, times: [0, 0.4, 1], ease: ['easeOut', [0.34, 1.56, 0.64, 1]] }}
                    >
                      <SfStar filled={Boolean(track.isLiked)} />
                    </motion.span>
                  </button>
                  <button
                    type="button"
                    className="bl-player__actbtn"
                    onClick={() => setMoreOpen(true)}
                    aria-label="更多"
                    title="更多"
                  >
                    <Ellipsis size={22} />
                  </button>
                </div>
              </div>
              <button
                type="button"
                className="bl-player__artist"
                onClick={openArtistSpace}
                title={`查看 ${track.artist} 的空间`}
              >
                {track.artist}
              </button>
            </div>
          </div>

          <motion.div
            className="bl-player__lyrics"
            initial={false}
            animate={lyricsOpen && !lyricClosing ? { opacity: 1, y: 0 } : { opacity: 0, y: 44 }}
            transition={lyricClosing
              ? { duration: 0.18, ease: [0.36, 0, 0.72, 1] }
              // MeiloX appleMusicLyricSpring：spring(dampingRatio 1.2, stiffness 800)，收得极快不拖尾
              : { type: 'spring', stiffness: 800, damping: 68, mass: 1 }}
          >
            <LyricsPanel
              lyrics={lyrics}
              track={track}
              currentTime={progress}
              duration={duration}
              isPlaying={player.isPlaying}
              onTogglePlay={player.togglePlay}
              onSeek={setProgress}
              searchSignal={lyricSearchTick}
              onBack={() => showLyrics(false)}
              onToggleChrome={() => { setLyricsQuiet(value => !value); haptic('light') }}
              onChromeGesture={(hide) => {
                setLyricsQuiet((current) => {
                  if (current === hide) return current
                  haptic('light')
                  return hide
                })
              }}
              chromeQuiet={lyricsQuiet}
            />

          </motion.div>

          <motion.div
            className="bl-player__queue"
            initial={false}
            animate={queuePage ? { opacity: 1, y: 0 } : { opacity: 0, y: 24 }}
            transition={queuePage
              ? { type: 'spring', stiffness: 520, damping: 34, mass: 0.9 }
              : { duration: 0.2, ease: [0.36, 0, 0.72, 1] }}
          >
            <QueueList onClose={() => setQueuePage(false)} />
          </motion.div>

          <div
            className={`bl-player__seek${seeking ? ' is-dragging' : ''}`}
            onPointerDown={() => setSeeking(true)}
            onPointerUp={() => { setSeeking(false); haptic('light') }}
            onPointerCancel={() => setSeeking(false)}
          >
            {/* MeiloX 播放页默认是 ProgressBarStyle.LINEAR（AppleMusicProgressSlider）：
                7dp 直线、按下弹到 12dp 并整体放大到 1.05，未播 白 50%×轨道 60%、已播纯白×60%，
                已播段右端被外轮廓裁平，没有圆形 thumb。WAVE（动态波浪）是设置里的可选皮肤，不做。 */}
            <div className="bl-player__track" aria-hidden>
              <span
                className="bl-player__track-fill"
                style={{ width: `${duration > 0 ? Math.min(100, (progress / duration) * 100) : 0}%` }}
              />
            </div>
            <Range label="播放进度" value={progress} max={duration} onChange={setProgress} />
          </div>
          <div className="bl-player__times">
            <span>{formatDuration(progress)}</span>
            <span className="bl-player__quality-wrap" ref={qualityRef}>
              <button
                type="button"
                className={`bl-player__quality ${qualityOpen ? 'is-open' : ''}`}
                onClick={() => { setQualityOpen(value => !value); haptic('light') }}
                aria-label={`音质：${settings.playQuality}`}
                aria-expanded={qualityOpen}
              >
                <AudioWaveform size={10} />
                {settings.playQuality}
              </button>
              <AnimatePresence>
                {qualityOpen ? (
                  <motion.div
                    className="bl-player__qmenu"
                    role="menu"
                    initial={{ opacity: 0, y: 6, scale: 0.96 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.16, ease: [0.32, 0.72, 0, 1] }}
                  >
                    {PLAY_QUALITIES.map(option => (
                      <button
                        key={option}
                        type="button"
                        role="menuitemradio"
                        aria-checked={option === settings.playQuality}
                        className={option === settings.playQuality ? 'is-on' : ''}
                        onClick={() => { setAppSettings({ playQuality: option }); setQualityOpen(false); haptic('light') }}
                      >
                        <span className="bl-player__qcheck">{option === settings.playQuality ? '✓' : ''}</span>
                        {option}
                      </button>
                    ))}
                  </motion.div>
                ) : null}
              </AnimatePresence>
            </span>
            <span>-{formatDuration(Math.max(0, duration - progress))}</span>
          </div>

          <div className="bl-player__transport">
            <button
              type="button"
              className="bl-player__skip"
              onClick={() => { setPrevClicks(value => value + 1); player.prev() }}
              aria-label="上一首"
              title="上一首"
            >
              <SkipGlyph clickCount={prevClicks} />
            </button>
            <button
              type="button"
              className="bl-player__play"
              onClick={player.togglePlay}
              disabled={player.loadingAudio}
              aria-label={player.isPlaying ? '暂停' : '播放'}
            >
              <span className="bl-player__playicon">
                <PlayPauseGlyph playing={player.isPlaying} />
              </span>
            </button>
            <button
              type="button"
              className="bl-player__skip"
              onClick={() => { setNextClicks(value => value + 1); player.next() }}
              aria-label="下一首"
              title="下一首"
            >
              <SkipGlyph forward clickCount={nextClicks} />
            </button>
          </div>

          <div className="bl-player__bottom">
            <button
              type="button"
              className={`bl-player__act ${commentsOpen ? 'is-open' : ''}`}
              onClick={() => setCommentsOpen(true)}
              aria-label={`评论${commentsTotal > 0 ? `，${commentsTotal} 条` : ''}`}
            >
              <MessageSquareMore size={22} strokeWidth={2.15} />
            </button>
            <button
              type="button"
              className={`bl-player__act ${mode.active ? 'is-on' : ''}`}
              onClick={mode.cycle}
              aria-label={mode.label}
              title={mode.label}
            >
              {/* MeiloX 用 AnimatedContent 切播放模式图标：淡入淡出 + 轻微缩放 */}
              <span className="bl-mode-swap">
                <AnimatePresence initial={false}>
                  <motion.span
                    key={mode.key}
                    initial={{ opacity: 0, scale: 0.6 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.6 }}
                    transition={{ duration: 0.2, ease: [0.32, 0.72, 0, 1] }}
                  >
                    <mode.Icon size={22} strokeWidth={2.15} />
                  </motion.span>
                </AnimatePresence>
              </span>
            </button>
            <button
              type="button"
              className={`bl-player__act ${queuePage ? 'is-open' : ''}`}
              onClick={() => { showLyrics(false); setQueuePage(value => !value) }}
              aria-label={`播放队列（${mode.label}）`}
              title="播放队列"
            >
              <List size={22} strokeWidth={2.15} />
            </button>
          </div>

          <Sheet open={moreOpen} title="更多" onClose={() => setMoreOpen(false)}>
            <MoreMenu
              track={track}
              onDownloaded={() => setMoreOpen(false)}
              onOpenVideo={() => { setMoreOpen(false); openSourceVideo() }}
              onSearchLyrics={openLyricSearch}
              onOpenSleep={() => { setMoreOpen(false); setSleepOpen(true) }}
              onOpenRate={() => { setMoreOpen(false); setRateOpen(true) }}
              fullscreen={mobile ? null : { value: fullscreen, onToggle: () => { setMoreOpen(false); toggleFullscreen() } }}
            />
          </Sheet>

          <Sheet
            open={sleepOpen}
            title="定时播放"
            subtitle={player.sleepRemaining !== null ? `剩余 ${formatSleep(player.sleepRemaining)}，结束前音量逐渐减弱` : '播放指定时长后自动停止'}
            onClose={() => setSleepOpen(false)}
          >
            <div className="bl-sleep">
              <div className="bl-sleep__val">
                <strong>{sleepMinutes}</strong>
                <span>分钟</span>
              </div>
              <Range
                value={sleepMinutes}
                min={1}
                max={SLEEP_MAX}
                label="定时时长"
                onChange={setSleepMinutes}
              />
              <div className="bl-sleep__scale">
                <span>1</span>
                <span>{SLEEP_MAX}</span>
              </div>
              <div className="bl-sleep__chips">
                {SLEEP_OPTIONS.map(minutes => (
                  <button
                    key={minutes}
                    type="button"
                    className={minutes === sleepMinutes ? 'is-on' : ''}
                    onClick={() => setSleepMinutes(minutes)}
                  >
                    {minutes}
                  </button>
                ))}
              </div>
              <div className="bl-sleep__acts">
                <button
                  type="button"
                  className="bl-btn bl-btn--pri"
                  onClick={() => { player.setSleepTimer(sleepMinutes); setSleepOpen(false) }}
                >
                  {player.sleepRemaining !== null ? '更新定时' : '开始定时'}
                </button>
                {player.sleepRemaining !== null && (
                  <button
                    type="button"
                    className="bl-btn bl-btn--ghost"
                    onClick={() => { player.setSleepTimer(null); setSleepOpen(false) }}
                  >
                    取消定时
                  </button>
                )}
              </div>
            </div>
          </Sheet>

          <Sheet
            open={rateOpen}
            title="播放速度"
            subtitle={`当前 ${player.playbackRate}×，保持音调不变`}
            onClose={() => setRateOpen(false)}
          >
            <div className="bl-mmenu">
              {PLAYBACK_RATES.map(rate => (
                <button
                  key={rate}
                  type="button"
                  className="bl-mmenu__row"
                  onClick={() => { player.setPlaybackRate(rate); setRateOpen(false) }}
                >
                  <Gauge size={20} />
                  <span>{rate}×{player.playbackRate === rate ? '（当前）' : ''}</span>
                </button>
              ))}
            </div>
          </Sheet>

          <Sheet
            open={commentsOpen}
            title={`评论${commentsTotal > 0 ? ` · ${formatCount(commentsTotal)} 条` : ''}`}
            onClose={() => setCommentsOpen(false)}
          >
            <CommentsPanel
              comments={comments}
              status={commentsStatus}
              error={commentsError}
              total={commentsTotal}
              hasMore={comments.length > 0 && comments.length < commentsTotal}
              loadingMore={commentsLoadingMore}
              onRetry={() => loadComments(1)}
              onLoadMore={() => loadComments(commentsPage + 1)}
            />
          </Sheet>
        </motion.div>
      )}
      {coverFlight && (
        <motion.img
          className="bl-cover-flight"
          src={coverFlight.url}
          alt=""
          aria-hidden
          draggable={false}
          initial={{
            left: coverFlight.from.left,
            top: coverFlight.from.top,
            width: coverFlight.from.width,
            height: coverFlight.from.height,
            borderRadius: coverFlight.from.radius,
          }}
          animate={{
            left: coverFlight.to.left,
            top: coverFlight.to.top,
            width: coverFlight.to.width,
            height: coverFlight.to.height,
            borderRadius: coverFlight.to.radius,
          }}
          transition={{ duration: 0.42, ease: [0.22, 0.9, 0.24, 1] }}
          onAnimationComplete={endCoverFlight}
        />
      )}
      {coverZoom && track?.coverUrl && (
        <ArtworkViewer url={track.coverUrl} title={track.title} onClose={() => setCoverZoom(false)} />
      )}
    </AnimatePresence>
  )
}

const PLAY_QUALITIES: Array<AppSettings['playQuality']> = ['标准', '高品质', '无损']
const SLEEP_OPTIONS = [15, 30, 45, 60, 90]
const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2]
/** 拖动条上限：2 小时足够睡前使用，步长固定 1 分钟 */
const SLEEP_MAX = 120

function formatSleep(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s} 秒`
}

/** 顶栏「⋯」里的二级操作：原来底部那一排都收在这里。 */
function MoreMenu({
  track,
  onDownloaded,
  onOpenVideo,
  onSearchLyrics,
  onOpenSleep,
  onOpenRate,
  fullscreen,
}: {
  track: Track
  onDownloaded: () => void
  onOpenVideo: () => void
  onSearchLyrics: () => void
  onOpenSleep: () => void
  onOpenRate: () => void
  fullscreen: { value: boolean; onToggle: () => void } | null
}) {
  const record = useDownloadRecord(track.id)
  const { showToast, sleepRemaining, playbackRate } = usePlayer()
  const busy = Boolean(record && ['preparing', 'queued', 'downloading', 'paused'].includes(record.state))
  const done = record?.state === 'completed'

  const download = async () => {
    if (!canDownload()) { showToast('请在 Android 或 Windows 客户端中下载'); return }
    try {
      await startDownload(track)
      showToast('已加入下载，可在本地查看进度')
      onDownloaded()
    } catch (error) {
      showToast(error instanceof Error ? error.message : '无法开始下载')
    }
  }

  return (
    <div className="bl-mmenu">
      <button
        type="button"
        className="bl-mmenu__row"
        onClick={() => { if (!busy && !done) void download() }}
        disabled={busy || done}
      >
        {done ? <Check size={20} /> : busy ? <Loader2 size={20} className="bl-spin" /> : <Download size={20} />}
        <span>{done ? '已下载' : busy ? '下载中…' : '下载'}</span>
      </button>
      <button type="button" className="bl-mmenu__row" onClick={onOpenVideo} disabled={!track.bvid}>
        <ExternalLink size={20} />
        <span>在浏览器打开视频</span>
      </button>
      <button type="button" className="bl-mmenu__row" onClick={onSearchLyrics}>
        <Search size={20} />
        <span>搜索歌词</span>
      </button>
      <button type="button" className="bl-mmenu__row" onClick={onOpenRate}>
        <Gauge size={20} />
        <span>{playbackRate !== 1 ? `播放速度 · ${playbackRate}×` : '播放速度'}</span>
      </button>
      <button type="button" className="bl-mmenu__row" onClick={onOpenSleep}>
        <Timer size={20} />
        <span>{sleepRemaining !== null ? `定时播放 · 剩余 ${formatSleep(sleepRemaining)}` : '定时播放'}</span>
      </button>
      {fullscreen && (
        <button type="button" className="bl-mmenu__row" onClick={fullscreen.onToggle}>
          {fullscreen.value ? <Minimize2 size={20} /> : <Maximize2 size={20} />}
          <span>{fullscreen.value ? '退出全屏' : '全屏'}</span>
        </button>
      )}
    </div>
  )
}

function CommentItem({ comment }: { comment: VideoComment }) {
  return (
    <article className="bl-cm">
      <div className="bl-cm__av">
        {comment.avatar ? <img src={comment.avatar} alt="" /> : comment.author.slice(0, 1).toUpperCase()}
      </div>
      <div className="bl-cm__bd">
        <div className="bl-cm__nm">{comment.author} · {formatCommentTime(comment.createdAt)}</div>
        <p className="bl-cm__tx">{comment.message}</p>
        <div className="bl-cm__st">
          <span><ThumbsUp size={12} />{formatCount(comment.like)}</span>
          {comment.replyCount > 0 && <span>{formatCount(comment.replyCount)} 条回复</span>}
        </div>
      </div>
    </article>
  )
}

function CommentsPanel({
  comments,
  status,
  error,
  total,
  hasMore,
  loadingMore,
  onRetry,
  onLoadMore,
}: {
  comments: VideoComment[]
  status: 'idle' | 'loading' | 'ready' | 'error'
  error: string
  total: number
  hasMore: boolean
  loadingMore: boolean
  onRetry: () => void
  onLoadMore: () => void
}) {
  if (status === 'loading' || status === 'idle') {
    return <CommentSkeleton rows={4} />
  }

  if (status === 'error') {
    return (
      <div className="bl-lyr__empty" style={{ color: 'var(--bl-text-2)', background: 'var(--bl-card)' }}>
        <strong>评论加载失败</strong>
        <span>{error || '稍后再试一次'}</span>
        <button type="button" onClick={onRetry}><RefreshCw size={14} />重新加载</button>
      </div>
    )
  }

  return (
    <div>
      {comments.length === 0 ? (
        <div className="bl-lyr__empty" style={{ color: 'var(--bl-text-2)', background: 'var(--bl-card)' }}>
          <strong>暂无评论</strong>
          <span>这个视频下还没有可展示的评论</span>
        </div>
      ) : comments.map(comment => <CommentItem key={comment.id} comment={comment} />)}
      {hasMore && (
        <button type="button" className="bl-cm__more" onClick={onLoadMore} disabled={loadingMore}>
          {loadingMore ? <Loader2 size={15} className="bl-spin" /> : <MessageCircle size={15} />}
          {loadingMore ? '加载中…' : `加载更多评论（共 ${formatCount(total)} 条）`}
        </button>
      )}
      {!hasMore && comments.length > 0 && <p className="bl-note">已加载全部评论</p>}
    </div>
  )
}

function LyricsPanel({
  lyrics,
  track,
  currentTime,
  duration,
  isPlaying,
  onTogglePlay,
  onSeek,
  searchSignal,
  onBack,
  onToggleChrome,
  onChromeGesture,
  chromeQuiet,
}: {
  lyrics: ReturnType<typeof useLyrics>
  track: Track
  currentTime: number
  duration: number
  isPlaying: boolean
  onTogglePlay: () => void
  onSeek: (time: number) => void
  searchSignal: number
  onBack: () => void
  onToggleChrome: () => void
  onChromeGesture: (hide: boolean) => void
  chromeQuiet: boolean
}) {
  const { status, result, search, choose, retry } = lyrics
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<LyricCandidate[]>([])
  const [searching, setSearching] = useState(false)
  const [choosingId, setChoosingId] = useState<string | null>(null)

  const openSearch = () => {
    setQuery(`${track.title} ${track.artist}`.trim())
    setResults([])
    setSearchOpen(true)
  }

  // 顶栏「⋯ → 搜索歌词」进来时直接弹搜索
  useEffect(() => {
    if (searchSignal > 0) openSearch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchSignal])

  const doSearch = async () => {
    if (!query.trim()) return
    setSearching(true)
    setResults(await search(query))
    setSearching(false)
  }

  const pick = async (record: LyricCandidate) => {
    setChoosingId(record.id)
    await choose(record)
    setChoosingId(null)
    setSearchOpen(false)
  }

  return (
    <div className="bl-lyr">
      <div className="bl-lyr__top">
        <button type="button" className="bl-lyr__mini" onClick={onBack} aria-label="返回封面" title="返回封面">
          {track.coverUrl ? <img src={track.coverUrl} alt="" /> : <Music size={18} />}
        </button>
        <div className="bl-lyr__song">
          <span className="bl-lyr__song-tt">{track.title}</span>
          <span className="bl-lyr__song-by">{track.artist}</span>
        </div>
        <button type="button" className="bl-lyr__searchchip" onClick={openSearch} aria-label="搜索歌词">
          <Search size={15} />
        </button>
      </div>

      {status === 'loading' && (
        <div className="bl-lyr__empty"><Spinner /><span>匹配歌词中…</span></div>
      )}

      {status === 'empty' && (
        <div className="bl-lyr__empty">
          <Music size={32} />
          <strong>暂无歌词</strong>
          <span>这首歌在歌词库里还没有匹配到</span>
          <button type="button" onClick={openSearch}><Search size={14} />手动搜索歌词</button>
        </div>
      )}

      {(status === 'ok' || status === 'unsynced') && result && (
        <>
          {status === 'unsynced' && <p className="bl-lyr__hint">该版本无逐行时间轴，按普通歌词显示</p>}
          <LyricsView
            lines={result.lines}
            currentTime={currentTime}
            synced={result.synced}
            onSeek={onSeek}
            onToggleChrome={onToggleChrome}
            onChromeGesture={onChromeGesture}
            chromeQuiet={chromeQuiet}
          />
        </>
      )}

      <div className="bl-lyr__bottom">
        {track.coverUrl ? <img src={track.coverUrl} alt="" /> : <span className="bl-lyr__bottom-art"><Music size={16} /></span>}
        <div className="bl-lyr__bottom-txt">
          <b>{track.title}</b>
          <span>{track.artist} · {formatDuration(currentTime)} / {formatDuration(duration)}</span>
        </div>
        <button type="button" className="bl-lyr__bottom-play" onClick={onTogglePlay} aria-label={isPlaying ? '暂停' : '播放'}>
          {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
        </button>
        <i className="bl-lyr__bottom-bar" style={{ width: `${duration > 0 ? Math.min(100, currentTime / duration * 100) : 0}%` }} />
      </div>

      <Sheet open={searchOpen} title="手动匹配歌词" onClose={() => setSearchOpen(false)}>
        <div className="bl-ls-in">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') void doSearch() }}
            placeholder="歌名 歌手"
            aria-label="歌词搜索关键词"
          />
          <button type="button" className="bl-btn bl-btn--pri" onClick={doSearch} disabled={searching}>
            {searching ? <Spinner size={15} /> : <Search size={15} />}搜索
          </button>
        </div>
        {results.length === 0 && !searching && <p className="bl-note">输入歌名或歌手后搜索</p>}
        {results.map(record => (
          <button key={record.id} type="button" className="bl-ls-item" onClick={() => pick(record)} disabled={choosingId === record.id}>
            <span className="bl-ls-item__main">
              <b>{record.trackName}</b>
              <small>{record.artistName} · {record.albumName || 'QQ Music'} · {formatDuration(record.duration)}</small>
            </span>
            {choosingId === record.id ? <Spinner size={16} /> : <span className="bl-ls-item__pick">选择</span>}
          </button>
        ))}
        <div style={{ padding: '10px 16px 16px' }}>
          <button type="button" className="bl-btn" style={{ width: '100%' }} onClick={() => { retry(); setSearchOpen(false) }}>
            <RefreshCw size={14} />重新自动匹配
          </button>
        </div>
      </Sheet>
    </div>
  )
}

function formatCommentTime(seconds: number): string {
  if (!seconds) return ''
  const date = new Date(seconds * 1000)
  const diff = Math.max(0, Date.now() - date.getTime())
  const minute = 60 * 1000
  const hour = 60 * minute
  const day = 24 * hour
  if (diff < hour) return `${Math.max(1, Math.floor(diff / minute))}分钟前`
  if (diff < day) return `${Math.floor(diff / hour)}小时前`
  if (diff < 7 * day) return `${Math.floor(diff / day)}天前`
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
}
