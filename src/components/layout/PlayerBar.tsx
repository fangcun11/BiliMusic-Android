import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { usePlaybackMode } from '@/hooks/usePlaybackMode'
import { Heart, ListMusic, Pause, Play, SkipBack, SkipForward, Timer, Volume2, VolumeX } from 'lucide-react'
import { usePlayer, usePlayerProgress } from '@/contexts/PlayerContext'
import { useNowPlaying } from '@/contexts/NowPlayingContext'
import { useIsMobile } from '@/hooks/useIsMobile'
import { Range } from '@/components/bili/ui'
import { haptic } from '@/utils/haptics'

/**
 * 定时剩余时长格式化（与全屏播放页 formatSleep 完全同口径，单位：秒）：
 * - 不足 1 分钟：「N 秒」
 * - 1 分钟及以上：「m:ss」（分钟不进位到小时，与播放页一致）
 */
function formatSleepBadge(left: number): string {
  const m = Math.floor(left / 60)
  const s = left % 60
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s} 秒`
}

/** 悬浮迷你播放条：封面 / 标题 / 喜欢 / 上一首 / 播放 / 下一首 / 队列 / 定时角标。 */
export default function PlayerBar() {
  const player = usePlayer()
  const { progress, duration } = usePlayerProgress()
  const { open } = useNowPlaying()
  const mobile = useIsMobile()
  const mode = usePlaybackMode()
  const track = player.currentTrack
  const [dx, setDx] = useState(0)
  const dragging = useRef(false)
  const startX = useRef(0)
  const suppressClick = useRef(false)
  const armed = useRef(false)

  if (!track) return null

  // 迷你条左右滑：跟手位移，松手超过阈值切歌（MeiloX 的 MiniPlayerTrackSwipe）
  const onDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!mobile) return
    dragging.current = true
    armed.current = false
    startX.current = event.clientX
    setDx(0)
  }
  const onMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return
    const delta = event.clientX - startX.current
    if (Math.abs(delta) > 8) suppressClick.current = true
    if (!armed.current && Math.abs(delta) >= 56) { armed.current = true; haptic('tick') }
    setDx(Math.max(-120, Math.min(120, delta)))
  }
  const onUp = () => {
    if (!dragging.current) return
    dragging.current = false
    if (dx <= -56) { haptic('light'); player.next() }
    else if (dx >= 56) { haptic('light'); player.prev() }
    setDx(0)
  }

  const total = duration || track.duration || 0
  const percent = total > 0 ? Math.min(100, (progress / total) * 100) : 0
  const sleepLeft = player.sleepRemaining

  return (
    <div
      className="bl-mini"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onClickCapture={(event) => {
        if (!suppressClick.current) return
        suppressClick.current = false
        event.preventDefault()
        event.stopPropagation()
      }}
    >
      <i className="bl-mini__bar" style={{ width: `${percent}%` }} />

      <div
        className="bl-mini__main"
        data-dragging={dragging.current ? '1' : '0'}
        style={dx !== 0 ? { transform: `translateX(${dx}px)` } : undefined}
      >
        <button
          type="button"
          className="bl-mini__cover"
          onClick={() => open('lyrics')}
          aria-label="打开播放页"
        >
          <span className="bl-cv bl-cv--plain" style={{ width: 44, height: 44 }}>
            {track.coverUrl ? <img src={track.coverUrl} alt="" /> : null}
          </span>
        </button>

        <div className="bl-mini__text">
          <button
            type="button"
            className="bl-mini__title"
            onClick={() => open('lyrics')}
            aria-label="打开播放页"
          >
            <span className="bl-mini__tt">{track.title}</span>
          </button>
          <div className="bl-mini__meta">
            <span className="bl-mini__mt">{track.artist}</span>
            {sleepLeft !== null && (
              <button
                type="button"
                className="bl-mini__sleep"
                onClick={() => open('lyrics')}
                aria-label="打开定时播放面板"
                title="定时播放"
              >
                <Timer size={12} />
                <span>{formatSleepBadge(sleepLeft)}</span>
              </button>
            )}
          </div>
        </div>

        {!mobile && (
          <button
            type="button"
            className={`bl-mini__btn ${track.isLiked ? 'is-on' : ''}`}
            aria-label={track.isLiked ? '取消喜欢' : '喜欢'}
            aria-pressed={Boolean(track.isLiked)}
            onClick={() => player.toggleLike(track.id)}
          >
            <Heart size={18} fill={track.isLiked ? 'currentColor' : 'none'} />
          </button>
        )}
      </div>

      {!mobile && (
        <div className="bl-mini__vol">
          <button
            type="button"
            className="bl-mini__ib"
            aria-label={player.isMuted ? '取消静音' : '静音'}
            onClick={() => player.setIsMuted(!player.isMuted)}
          >
            {player.isMuted || player.volume <= 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
          </button>
          <Range
            label="音量"
            light
            value={player.isMuted ? 0 : player.volume}
            max={100}
            onChange={(value) => {
              player.setVolume(Math.round(value))
              if (player.isMuted && value > 0) player.setIsMuted(false)
            }}
          />
        </div>
      )}

      {!mobile && (
        <button type="button" className="bl-mini__btn" aria-label="上一首" onClick={player.prev}>
          <SkipBack size={19} fill="currentColor" />
        </button>
      )}
      <button
        type="button"
        className="bl-mini__btn"
        aria-label={player.isPlaying ? '暂停' : '播放'}
        onClick={player.togglePlay}
      >
        {player.isPlaying ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
      </button>
      <button type="button" className="bl-mini__btn" aria-label="下一首" onClick={player.next}>
        <SkipForward size={19} />
      </button>
      {!mobile && (
        <button
          type="button"
          className={`bl-mini__btn ${mode.active ? 'is-on' : ''}`}
          aria-label={`播放队列（${mode.label}）`}
          title={mode.label}
          onClick={() => open('queue')}
        >
          <ListMusic size={19} />
        </button>
      )}
    </div>
  )
}
