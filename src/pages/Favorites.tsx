import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Heart } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { FAVORITES_CHANGED_EVENT, loadFavoriteTracks, removeFavoriteTrack } from '@/utils/storage'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import ListActions from '@/components/bili/ListActions'
import { Empty, Page, PageHeader, TrackRow } from '@/components/bili/ui'
import type { Track } from '@/types'

export default function Favorites() {
  const [tracks, setTracks] = useState<Track[]>(() => loadFavoriteTracks())
  const player = usePlayer()
  const { openMenu } = useTrackMenu()
  const navigate = useNavigate()

  useEffect(() => {
    const refresh = () => setTracks(loadFavoriteTracks())
    window.addEventListener(FAVORITES_CHANGED_EVENT, refresh)
    return () => window.removeEventListener(FAVORITES_CHANGED_EVENT, refresh)
  }, [])

  const handleRemove = useCallback((trackId: string) => {
    setTracks(removeFavoriteTrack(trackId)) // 记墓碑，确保同步不复活
  }, [])

  return (
    <Page>
      <PageHeader
        title="我喜欢"
        subtitle={`${tracks.length} 首`}
        backTo="/mine"
        actions={<ListActions tracks={tracks} />}
      />

      {!tracks.length ? (
        <Empty
          icon={<Heart size={22} />}
          title="还没有喜欢的音乐"
          desc="在播放页或歌曲菜单点喜欢，喜欢的歌曲会出现在这里。"
          action={(
            <>
              <button type="button" className="bl-btn bl-btn--pri" onClick={() => navigate('/search')}>去搜索喜欢的歌</button>
              <button type="button" className="bl-btn" onClick={() => navigate('/subs')}>去订阅 UP 主</button>
            </>
          )}
        />
      ) : (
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
      )}
    </Page>
  )
}
