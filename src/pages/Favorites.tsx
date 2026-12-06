import { useCallback, useEffect, useState } from 'react'
import { Heart } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { FAVORITES_CHANGED_EVENT, loadFavoriteTracks, removeFavoriteTrack } from '@/utils/storage'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import ListActions from '@/components/bili/ListActions'
import { Empty, Page, Section, TrackRow } from '@/components/bili/ui'
import type { Track } from '@/types'

export default function Favorites() {
  const [tracks, setTracks] = useState<Track[]>(() => loadFavoriteTracks())
  const player = usePlayer()
  const { openMenu } = useTrackMenu()

  useEffect(() => {
    const refresh = () => setTracks(loadFavoriteTracks())
    window.addEventListener(FAVORITES_CHANGED_EVENT, refresh)
    return () => window.removeEventListener(FAVORITES_CHANGED_EVENT, refresh)
  }, [])

  const handleRemove = useCallback((trackId: string) => {
    setTracks(removeFavoriteTrack(trackId)) // 记墓碑，确保同步不复活
  }, [])

  if (!tracks.length) {
    return (
      <Page>
        <Empty
          icon={<Heart size={22} />}
          title="还没有喜欢的音乐"
          desc="在播放页或歌曲菜单点喜欢，收藏会出现在这里。"
        />
      </Page>
    )
  }

  return (
    <Page>
      <Section
        title={<><Heart size={16} color="var(--bl-pink)" />我喜欢</>}
        count={`${tracks.length} 首`}
        actions={<ListActions tracks={tracks} />}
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
              onMore={() => openMenu(track, { context: 'favorites', onRemove: () => handleRemove(track.id) })}
            />
          ))}
        </div>
      </Section>
    </Page>
  )
}
