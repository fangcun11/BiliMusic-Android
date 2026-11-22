import { ListPlus, SkipForward, Check } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import AddToPlaylistButton from '@/components/AddToPlaylistButton'
import DownloadButton from '@/components/DownloadButton'
import type { Track } from '@/types'

/**
 * 歌曲行内操作：下一首播放 / 加入播放列表
 *
 * 点击歌曲本身 = 立即播放（playNow）；这两个按钮才执行队列追加/插入逻辑。
 * 外层 stopPropagation，避免触发所在行/卡片的点击播放。
 */
export default function TrackActions({ track, size = 16 }: { track: Track; size?: number }) {
  const player = usePlayer()

  return (
    <div
      className="track-actions"
      onClick={(e) => e.stopPropagation()}
    >
      <ActionButton
        title="设为下一首"
        onClick={() => player.playNext(track)}
        icon={<SkipForward size={size} />}
      />
      <EnqueueButton track={track} size={size} />
      <AddToPlaylistButton track={track} size={size} />
      <DownloadButton track={track} size={size} />
    </div>
  )
}

export function EnqueueButton({ track, size = 16 }: { track: Track; size?: number }) {
  const player = usePlayer()
  const inQueue = player.queue.some(item => item.id === track.id)
  return <ActionButton
    title={inQueue ? '已在播放队列' : '添加到播放队列'}
    onClick={() => player.addToQueue(track)}
    icon={inQueue ? <Check size={size} /> : <ListPlus size={size} />}
  />
}

function ActionButton({ title, onClick, icon }: {
  title: string
  onClick: () => void
  icon: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={event => { event.stopPropagation(); onClick() }}
      title={title}
      aria-label={title}
      className="track-action-button"
    >
      {icon}
    </button>
  )
}
