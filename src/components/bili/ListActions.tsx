import { ListPlus, Play } from 'lucide-react'
import type { ReactNode } from 'react'
import { usePlayer } from '@/contexts/PlayerContext'
import { Btn } from '@/components/bili/ui'
import type { Track } from '@/types'

/** 列表级操作：播放全部 / 全部入列（对应播放器已有的 playAll、addTracksToQueue）。 */
export default function ListActions({ tracks, children, compact = false }: { tracks: Track[]; children?: ReactNode; compact?: boolean }) {
  const { playAll, addTracksToQueue } = usePlayer()
  if (!tracks.length) return null

  if (compact) {
    return (
      <>
        <button type="button" className="am-actbtn am-actbtn--play" onClick={() => playAll(tracks)} aria-label="播放全部" title="播放全部">
          <Play size={16} fill="currentColor" />
        </button>
        <button type="button" className="am-actbtn" onClick={() => addTracksToQueue(tracks)} aria-label="全部加入队列" title="全部加入队列">
          <ListPlus size={16} />
        </button>
        {children}
      </>
    )
  }

  return (
    <>
      <Btn primary small onClick={() => playAll(tracks)}>
        <Play size={12} fill="currentColor" />播放全部
      </Btn>
      <Btn small onClick={() => addTracksToQueue(tracks)}>
        <ListPlus size={13} />全部入列
      </Btn>
      {children}
    </>
  )
}
