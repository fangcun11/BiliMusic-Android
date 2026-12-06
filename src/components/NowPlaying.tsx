import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useNavigate } from 'react-router-dom'
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Heart,
  ListMusic,
  Loader2,
  Maximize2,
  MessageCircle,
  Mic2,
  Minimize2,
  Music,
  Pause,
  Play,
  RefreshCw,
  Search,
  SkipBack,
  SkipForward,
  ThumbsUp,
} from 'lucide-react'
import { usePlayer, usePlayerProgress } from '@/contexts/PlayerContext'
import { useNowPlaying } from '@/contexts/NowPlayingContext'
import { useAppSettings } from '@/hooks/useAppSettings'
import { useDownloadRecord } from '@/hooks/useDownloads'
import { useLyrics } from '@/hooks/useLyrics'
import { usePlaybackMode } from '@/hooks/usePlaybackMode'
import { isMobilePlatform } from '@/hooks/useIsMobile'
import { canDownload, startDownload } from '@/services/downloads'
import { getVideoComments, type VideoComment } from '@/services/api'
import LyricsView from '@/components/LyricsView'
import QueueList from '@/components/QueueList'
import { Cover, Range, Sheet, Spinner } from '@/components/bili/ui'
import { formatCount, formatDuration } from '@/utils/format'
import type { LyricCandidate } from '@/services/lyrics'
import type { Track } from '@/types'

const commentPageSize = 20

export default function NowPlaying() {
  const navigate = useNavigate()
  const player = usePlayer()
  const { progress, duration: liveDuration, setProgress } = usePlayerProgress()
  const { expanded, tab, close } = useNowPlaying()
  const { settings } = useAppSettings()
  const track = player.currentTrack
  const panelRef = useRef<HTMLDivElement>(null)
  const lyrics = useLyrics(track, expanded && settings.showLyrics)
  const duration = liveDuration || track?.duration || 0
  const mobile = isMobilePlatform()
  const mode = usePlaybackMode()

  const [lyricsOpen, setLyricsOpen] = useState(settings.showLyrics)
  const [queueOpen, setQueueOpen] = useState(false)
  const [commentsOpen, setCommentsOpen] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [commentsStatus, setCommentsStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [comments, setComments] = useState<VideoComment[]>([])
  const [commentsPage, setCommentsPage] = useState(1)
  const [commentsTotal, setCommentsTotal] = useState(0)
  const [commentsError, setCommentsError] = useState('')
  const [commentsLoadingMore, setCommentsLoadingMore] = useState(false)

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

  // 打开播放页时按来源决定展示：迷你条信息区 → 歌词（跟随设置），队列按钮 → 队列弹层
  useEffect(() => {
    if (!expanded) return
    if (tab === 'queue') {
      setQueueOpen(true)
      setLyricsOpen(false)
    } else if (tab === 'comments') {
      setCommentsOpen(true)
    } else {
      setLyricsOpen(settings.showLyrics)
    }
  }, [expanded, tab, settings.showLyrics])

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

  // 播放页的评论卡片需要预览两条，因此打开时取第一页
  useEffect(() => {
    if (expanded && commentsStatus === 'idle') void loadComments(1)
  }, [expanded, commentsStatus, loadComments])

  const upcoming = buildUpcoming(player.queue, track?.id)

  return (
    <AnimatePresence>
      {expanded && track && (
        <motion.div
          ref={panelRef}
          tabIndex={-1}
          role="region"
          aria-label="播放详情"
          key="now-playing"
          className={`bl-player ${lyricsOpen ? 'is-lyrics' : ''}`}
          initial={{ y: '100%' }}
          animate={{ y: 0 }}
          exit={{ y: '100%' }}
          transition={{ type: 'spring', stiffness: 320, damping: 34 }}
        >
          <div className="bl-player__stage">
            {track.coverUrl ? (
              <img className="bl-player__cover" src={track.coverUrl} alt={track.title} draggable={false} />
            ) : (
              <div className="bl-player__cover bl-player__cover--empty"><Music size={40} /></div>
            )}

            <div className="bl-player__nav">
              <button type="button" onClick={close} aria-label="收起" title="收起 (Esc)">
                <ChevronDown size={18} />收起
              </button>
              <span className="bl-tb">正在播放</span>
              <DownloadAction track={track} compact />
              <button type="button" onClick={openSourceVideo} aria-label="在浏览器中打开视频" title="在浏览器中打开视频">
                <ExternalLink size={17} />
              </button>
              {!mobile && (
                <button type="button" onClick={toggleFullscreen} aria-label={fullscreen ? '退出全屏' : '全屏'} title={fullscreen ? '退出全屏' : '全屏'}>
                  {fullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
                </button>
              )}
            </div>

            {lyricsOpen && (
              <div className="bl-player__lyrics">
                <LyricsPanel
                  lyrics={lyrics}
                  track={track}
                  currentTime={progress}
                  onSeek={setProgress}
                  enabled={settings.showLyrics}
                />
              </div>
            )}

            <div className="bl-player__seek">
              <span>{formatDuration(progress)}</span>
              <Range
                label="播放进度"
                value={progress}
                max={duration}
                onChange={setProgress}
              />
              <span>-{formatDuration(Math.max(duration - progress, 0))}</span>
            </div>
          </div>

          <div className="bl-player__body">
            <section className="bl-pcard">
              <h1 className="bl-player__tt">{track.title}</h1>
              <button type="button" className="bl-player__up" onClick={openArtistSpace} title={`查看 ${track.artist} 的空间`}>
                <span className="bl-player__up-av">{track.artist.slice(0, 1).toUpperCase()}</span>
                <span className="bl-player__up-nm">{track.artist}</span>
                <span className="bl-player__up-tag">UP主</span>
                {track.playCount ? <span className="bl-player__plays">{formatCount(track.playCount)}播放</span> : null}
                <span className="bl-player__up-go"><ChevronRight size={15} /></span>
              </button>

              <div className="bl-player__transport">
                <button type="button" className={`bl-ib ${mode.active ? 'is-on' : ''}`} onClick={mode.cycle} aria-label={mode.label} title={mode.label}>
                  <mode.Icon size={19} />
                </button>
                <button type="button" className="bl-ib" onClick={player.prev} aria-label="上一首" title="上一首">
                  <SkipBack size={25} />
                </button>
                <button
                  type="button"
                  className="bl-player__play"
                  onClick={player.togglePlay}
                  disabled={player.loadingAudio}
                  aria-label={player.isPlaying ? '暂停' : '播放'}
                >
                  {player.loadingAudio
                    ? <Loader2 size={24} className="bl-spin" />
                    : player.isPlaying
                      ? <Pause size={26} fill="currentColor" />
                      : <Play size={26} fill="currentColor" style={{ marginLeft: 3 }} />}
                </button>
                <button type="button" className="bl-ib" onClick={player.next} aria-label="下一首" title="下一首">
                  <SkipForward size={25} />
                </button>
                <button
                  type="button"
                  className={`bl-ib ${lyricsOpen ? 'is-on' : ''}`}
                  onClick={() => setLyricsOpen(value => !value)}
                  aria-label="歌词"
                  aria-pressed={lyricsOpen}
                  title={lyricsOpen ? '收起歌词' : '显示歌词'}
                >
                  <Mic2 size={18} />
                </button>
              </div>

              <div className="bl-player__acts">
                <Action
                  active={Boolean(track.isLiked)}
                  label={track.isLiked ? '已喜欢' : '喜欢'}
                  icon={<Heart size={20} fill={track.isLiked ? 'currentColor' : 'none'} />}
                  onClick={() => player.toggleLike(track.id)}
                />
                <DownloadAction track={track} />
                <Action
                  active={queueOpen}
                  label="队列"
                  icon={<ListMusic size={20} />}
                  onClick={() => setQueueOpen(true)}
                />
                <Action
                  active={commentsOpen}
                  label="评论"
                  icon={<MessageCircle size={20} />}
                  onClick={() => setCommentsOpen(true)}
                />
                <Action label="打开视频" icon={<ExternalLink size={20} />} onClick={openSourceVideo} />
              </div>
            </section>

            <section className="bl-pcard">
              <div className="bl-psec">
                <h3>接下来播放</h3>
                <button type="button" onClick={() => setQueueOpen(true)}>
                  全部 {player.queue.length} 首<ChevronRight size={13} />
                </button>
              </div>
              {upcoming.length > 0 ? upcoming.map(item => (
                <button
                  key={item.track.id}
                  type="button"
                  className="bl-pnext"
                  onClick={() => player.playNow(item.track)}
                >
                  <Cover src={item.track.coverUrl} shape="sq" plain />
                  <span className="bl-pnext__main">
                    <span className="bl-pnext__t">{item.track.title}</span>
                    <span className="bl-pnext__m">{item.track.artist}</span>
                  </span>
                  <span className="bl-pnext__d">{formatDuration(item.track.duration)}</span>
                </button>
              )) : <p className="bl-note">队列里没有其他歌曲</p>}
            </section>

            <section className="bl-pcard">
              <div className="bl-psec">
                <h3>评论{commentsTotal > 0 ? ` · ${formatCount(commentsTotal)}` : ''}</h3>
                <button type="button" onClick={() => setCommentsOpen(true)}>
                  查看全部<ChevronRight size={13} />
                </button>
              </div>
              {commentsStatus === 'loading' || commentsStatus === 'idle' ? (
                <div className="bl-pcm-state"><Spinner size={18} /><span>正在加载评论…</span></div>
              ) : commentsStatus === 'error' ? (
                <div className="bl-pcm-state">
                  <span>{commentsError || '评论加载失败'}</span>
                  <button type="button" className="bl-btn bl-btn--sm" onClick={() => void loadComments(1)}>
                    <RefreshCw size={13} />重试
                  </button>
                </div>
              ) : comments.length === 0 ? (
                <p className="bl-note">这个视频下还没有可展示的评论</p>
              ) : comments.slice(0, 2).map(comment => <CommentItem key={comment.id} comment={comment} />)}
            </section>
          </div>

          <Sheet
            open={queueOpen}
            title={`播放队列 · ${player.queue.length} 首`}
            onClose={() => setQueueOpen(false)}
          >
            <QueueList />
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
    </AnimatePresence>
  )
}

/** 队列中当前曲目之后的 3 首（循环取，跳过自己）。 */
function buildUpcoming(queue: Track[], currentId?: string): Array<{ track: Track; index: number }> {
  if (!currentId || queue.length < 2) return []
  const index = queue.findIndex(item => item.id === currentId)
  if (index < 0) return []
  const result: Array<{ track: Track; index: number }> = []
  for (let step = 1; step < queue.length && result.length < 3; step++) {
    const item = queue[(index + step) % queue.length]
    if (item.id !== currentId) result.push({ track: item, index: (index + step) % queue.length })
  }
  return result
}

function Action({
  icon,
  label,
  onClick,
  active = false,
}: {
  icon: ReactNode
  label: string
  onClick: () => void
  active?: boolean
}) {
  return (
    <button type="button" className={active ? 'is-on' : ''} onClick={onClick} aria-label={label}>
      {icon}
      <span>{label}</span>
    </button>
  )
}

function DownloadAction({ track, compact = false }: { track: Track; compact?: boolean }) {
  const record = useDownloadRecord(track.id)
  const { showToast } = usePlayer()
  const busy = Boolean(record && ['preparing', 'queued', 'downloading', 'paused'].includes(record.state))
  const done = record?.state === 'completed'

  const run = async () => {
    if (!canDownload()) { showToast('请在 Android 或 Windows 客户端中下载'); return }
    try {
      await startDownload(track)
      showToast('已加入下载，可在本地查看进度')
    } catch (error) {
      showToast(error instanceof Error ? error.message : '无法开始下载')
    }
  }

  if (compact) {
    return (
      <button type="button" onClick={run} disabled={busy || done} aria-label={done ? '已下载' : busy ? '下载中' : '下载'} title={done ? '已下载' : '下载'}>
        {done ? <Check size={17} /> : busy ? <Loader2 size={17} className="bl-spin" /> : <Download size={17} />}
      </button>
    )
  }

  return (
    <Action
      label={done ? '已下载' : busy ? '下载中' : '下载'}
      icon={done ? <Check size={20} /> : busy ? <Loader2 size={20} className="bl-spin" /> : <Download size={20} />}
      onClick={() => { if (!busy && !done) void run() }}
    />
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
    return <div className="bl-lyr__empty"><Spinner /><span>正在加载评论…</span></div>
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
  onSeek,
  enabled,
}: {
  lyrics: ReturnType<typeof useLyrics>
  track: Track
  currentTime: number
  onSeek: (time: number) => void
  enabled: boolean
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

  if (!enabled) {
    return (
      <div className="bl-lyr">
        <div className="bl-lyr__empty">
          <Music size={30} />
          <strong>歌词显示已关闭</strong>
          <span>可以在设置 → 播放 中重新开启</span>
        </div>
      </div>
    )
  }

  return (
    <div className="bl-lyr">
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
          <LyricsView lines={result.lines} currentTime={currentTime} synced={result.synced} onSeek={onSeek} />
        </>
      )}

      {status === 'ok' && (
        <div className="bl-lyr__tools">
          <button type="button" className="bl-btn bl-btn--sm" onClick={openSearch}>
            <Search size={12} />手动搜索
          </button>
        </div>
      )}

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
