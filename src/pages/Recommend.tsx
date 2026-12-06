import { useCallback, useEffect, useState } from 'react'
import { Flame, Music, RefreshCw, Sparkles } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { getMusicCenterRank, getNewSongs, type MusicSong } from '@/services/api'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import ListActions from '@/components/bili/ListActions'
import { Empty, Page, Section, Spinner, TrackRow } from '@/components/bili/ui'
import type { Track } from '@/types'

function songToTrack(s: MusicSong): Track {
  return {
    id: s.bvid,
    title: s.title,
    artist: s.artist,
    coverUrl: s.coverUrl,
    duration: 0,
    videoUrl: `https://www.bilibili.com/video/${s.bvid}`,
    bvid: s.bvid,
    aid: s.aid,
    cid: s.cid,
    playCount: 0,
    isLiked: false,
  }
}

export default function Recommend() {
  const [rankSongs, setRankSongs] = useState<MusicSong[]>([])
  const [newSongs, setNewSongs] = useState<MusicSong[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const player = usePlayer()
  const { openMenu } = useTrackMenu()

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError(null)
    let ok = false
    try {
      const rank = await getMusicCenterRank(30)
      setRankSongs(rank)
      ok = ok || rank.length > 0
    } catch {
      // 单区块失败不影响另一个。
    }
    try {
      const fresh = await getNewSongs()
      setNewSongs(fresh)
      ok = ok || fresh.length > 0
    } catch {
      // ignore
    }
    if (!ok) setError('加载失败')
    setLoading(false)
  }, [])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const handlePlay = (song: MusicSong) => player.playNow(songToTrack(song))
  const ranks = rankSongs.slice(0, 18).map(songToTrack)
  const fresh = newSongs.slice(0, 3).map(songToTrack)

  if (loading) {
    return <Page><div style={{ padding: 56, display: 'grid', placeItems: 'center' }}><Spinner size={26} /></div></Page>
  }

  if (error) {
    return (
      <Page>
        <Empty
          icon={<RefreshCw size={22} />}
          title="加载失败"
          desc="推荐内容没能取到，检查网络后重试。"
          action={<button type="button" className="bl-btn bl-btn--pri" onClick={() => void loadAll()}>重新加载</button>}
        />
      </Page>
    )
  }

  return (
    <Page>
      <Section
        title={<><Flame size={16} color="var(--bl-pink)" />热歌榜</>}
        count={`${ranks.length} 首`}
        actions={<ListActions tracks={ranks} />}
      >
        <div className="bl-list">
          {ranks.map((track, index) => (
            <TrackRow
              key={track.id}
              track={track}
              index={index + 1}
              current={player.currentTrack?.id === track.id}
              playing={player.isPlaying}
              onPlay={() => handlePlay(rankSongs[index])}
              onMore={() => openMenu(track)}
            />
          ))}
        </div>
      </Section>

      <Section
        title={<><Sparkles size={16} color="var(--bl-pink)" />新歌速递</>}
        count={`${fresh.length} 首`}
        actions={<ListActions tracks={fresh} />}
      >
        <div className="bl-list">
          {fresh.map((track, index) => (
            <TrackRow
              key={track.id}
              track={track}
              index={index + 1}
              current={player.currentTrack?.id === track.id}
              playing={player.isPlaying}
              onPlay={() => handlePlay(newSongs[index])}
              onMore={() => openMenu(track)}
            />
          ))}
        </div>
      </Section>

      {!ranks.length && !fresh.length && (
        <Empty icon={<Music size={22} />} title="暂时没有推荐" desc="稍后再来看看。" />
      )}
    </Page>
  )
}
