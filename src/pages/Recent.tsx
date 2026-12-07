import { useCallback, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Clock, Trash2 } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { loadRecentTracks, saveRecentTracks } from '@/utils/storage'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import { confirmAction } from '@/components/bili/Confirm'
import ListActions from '@/components/bili/ListActions'
import { Empty, Page, PageHeader, TrackRow } from '@/components/bili/ui'
import type { Track } from '@/types'

export default function Recent() {
  const [tracks, setTracks] = useState<Track[]>(() => loadRecentTracks())
  const player = usePlayer()
  const { openMenu } = useTrackMenu()
  const navigate = useNavigate()

  const handleClear = useCallback(() => {
    if (!tracks.length) return
    void confirmAction({
      title: '清空最近播放？',
      desc: '将删除全部最近播放记录，已下载的歌曲不受影响。',
      confirmLabel: '清空',
      danger: true,
    }).then(ok => {
      if (!ok) return
      saveRecentTracks([])
      setTracks([])
    })
  }, [tracks.length])

  const headerActions = tracks.length ? (
    <ListActions tracks={tracks}>
      <button
        type="button"
        className="bl-iconbtn is-danger"
        onClick={handleClear}
        aria-label="清空最近播放"
        title="清空最近播放"
      >
        <Trash2 size={16} />
      </button>
    </ListActions>
  ) : null

  return (
    <Page>
      <PageHeader
        showBack={false}
        title="最近播放"
        subtitle="最近播放过的歌曲"
        actions={headerActions}
      />

      {!tracks.length ? (
        <Empty
          icon={<Clock size={22} />}
          title="暂无播放记录"
          desc="播放歌曲后将在此显示。"
          action={(
            <button type="button" className="bl-btn bl-btn--pri" onClick={() => navigate('/search')}>去搜索听歌</button>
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
              onMore={() => openMenu(track)}
            />
          ))}
        </div>
      )}
    </Page>
  )
}
