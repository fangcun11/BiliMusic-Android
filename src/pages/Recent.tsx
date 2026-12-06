import { useCallback, useState } from 'react'
import { Clock, Trash2 } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { loadRecentTracks, saveRecentTracks } from '@/utils/storage'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import ListActions from '@/components/bili/ListActions'
import { Empty, Page, Section, TrackRow } from '@/components/bili/ui'
import type { Track } from '@/types'

export default function Recent() {
  const [tracks, setTracks] = useState<Track[]>(() => loadRecentTracks())
  const player = usePlayer()
  const { openMenu } = useTrackMenu()

  const handleClear = useCallback(() => {
    if (!tracks.length) return
    if (!window.confirm('清空全部最近播放记录？')) return
    saveRecentTracks([])
    setTracks([])
  }, [tracks.length])

  if (!tracks.length) {
    return (
      <Page>
        <Empty icon={<Clock size={22} />} title="暂无播放记录" desc="播放歌曲后将在此显示。" />
      </Page>
    )
  }

  return (
    <Page>
      <Section
        title={<><Clock size={16} color="var(--bl-pink)" />最近播放</>}
        count={`${tracks.length} 首`}
        actions={(
          <ListActions tracks={tracks}>
            <button type="button" className="bl-btn bl-btn--sm" onClick={handleClear}>
              <Trash2 size={13} />清空
            </button>
          </ListActions>
        )}
      >
        <div className="bl-list">
          {tracks.map((track, index) => (
            <TrackRow
              key={track.id + String(index)}
              track={track}
              index={index + 1}
              current={player.currentTrack?.id === track.id}
              playing={player.isPlaying}
              onPlay={() => player.playNow(track)}
              onMore={() => openMenu(track)}
            />
          ))}
        </div>
      </Section>
    </Page>
  )
}
