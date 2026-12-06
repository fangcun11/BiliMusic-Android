import { ListPlus, Play } from 'lucide-react'
import type { ReactNode } from 'react'
import { usePlayer } from '@/contexts/PlayerContext'
import { Btn } from '@/components/bili/ui'
import type { Track } from '@/types'

/** 列表级操作：播放全部 / 全部入列（对应播放器已有的 playAll、addTracksToQueue）。 */
export default function ListActions({ tracks, children }: { tracks: Track[]; children?: ReactNode }) {
  const { playAll, addTracksToQueue } = usePlayer()
  if (!tracks.length) return null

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
