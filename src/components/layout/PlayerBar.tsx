import { usePlaybackMode } from '@/hooks/usePlaybackMode'
import { ListMusic, Pause, Play, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { usePlayer, usePlayerProgress } from '@/contexts/PlayerContext'
import { useNowPlaying } from '@/contexts/NowPlayingContext'
import { useIsMobile } from '@/hooks/useIsMobile'
import { Range } from '@/components/bili/ui'

/** 悬浮迷你播放条：封面 / 标题 / 播放 / 下一首 / 队列。 */
export default function PlayerBar() {
  const player = usePlayer()
  const { progress, duration } = usePlayerProgress()
  const { open } = useNowPlaying()
  const mobile = useIsMobile()
  const mode = usePlaybackMode()
  const track = player.currentTrack

  if (!track) return null

  const total = duration || track.duration || 0
  const percent = total > 0 ? Math.min(100, (progress / total) * 100) : 0

  return (
    <div className="bl-mini">
      <i className="bl-mini__bar" style={{ width: `${percent}%` }} />
      <button type="button" className="bl-mini__info" onClick={() => open('lyrics')} aria-label="打开播放页">
        <span className="bl-cv bl-cv--plain" style={{ width: 40, height: 40 }}>
          {track.coverUrl ? <img src={track.coverUrl} alt="" /> : null}
        </span>
        <span style={{ minWidth: 0, flex: 1 }}>
          <span className="bl-mini__tt" style={{ display: 'block' }}>{track.title}</span>
          <span className="bl-mini__mt" style={{ display: 'block' }}>{track.artist}</span>
        </span>
      </button>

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

      <button
        type="button"
        className="bl-mini__ib"
        aria-label={player.isPlaying ? '暂停' : '播放'}
        onClick={player.togglePlay}
      >
        {player.isPlaying ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
      </button>
      <button type="button" className="bl-mini__ib" aria-label="下一首" onClick={player.next}>
        <SkipForward size={19} />
      </button>
      <button
        type="button"
        className={`bl-mini__ib ${mode.active ? 'is-on' : ''}`}
        aria-label={`播放队列（${mode.label}）`}
        title={mode.label}
        onClick={() => open('queue')}
      >
        <ListMusic size={19} />
      </button>
    </div>
  )
}
