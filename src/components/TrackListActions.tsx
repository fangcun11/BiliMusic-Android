import { ListPlus, Play } from 'lucide-react'
import type { ReactNode } from 'react'
import { usePlayer } from '@/contexts/PlayerContext'
import type { Track } from '@/types'

export default function TrackListActions({ tracks, children }: { tracks: Track[]; children?: ReactNode }) {
  const { playAll, addTracksToQueue } = usePlayer()
  if (!tracks.length) return null

  return (
    <div className="track-list-actions" role="group" aria-label="列表播放操作">
      <button type="button" onClick={() => playAll(tracks)}>
        <Play size={15} fill="currentColor" />播放全部
      </button>
      <button type="button" onClick={() => addTracksToQueue(tracks)}>
        <ListPlus size={17} />全部入列
      </button>
      {children}
    </div>
  )
}
