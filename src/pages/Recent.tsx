import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Clock, Play } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { loadRecentTracks, saveRecentTracks } from '@/utils/storage'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import { useRouteActive } from '@/contexts/RouteActiveContext'
import { confirmAction } from '@/components/bili/Confirm'
import { Cover, Empty, Page, PageHeader, TrackRow } from '@/components/bili/ui'
import { formatDuration } from '@/utils/format'
import type { Track } from '@/types'

export default function Recent() {
  const [tracks, setTracks] = useState<Track[]>(() => loadRecentTracks())
  const player = usePlayer()
  const { openMenu } = useTrackMenu()
  const navigate = useNavigate()
  const active = useRouteActive()

  // 页面保活后不会重新挂载：回到这个 tab 时重新读一次，播放记录才会跟上
  useEffect(() => {
    if (!active) return
    setTracks(loadRecentTracks())
  }, [active])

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
    <button
      type="button"
      className="bl-textbtn is-danger"
      onClick={handleClear}
      aria-label="清空最近播放"
    >
      清除
    </button>
  ) : null

  return (
    <Page>
      <PageHeader
        showBack={false}
        title="最近"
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
        <>
          <div className="am-label">继续收听</div>
          <button type="button" className="am-continue" onClick={() => player.playNow(tracks[0])}>
            <Cover src={tracks[0].coverUrl} shape="sq" plain />
            <span className="am-continue__main">
              <span className="am-continue__t">{tracks[0].title}</span>
              <span className="am-continue__s">{tracks[0].artist} · {formatDuration(tracks[0].duration)}</span>
            </span>
            <span className="am-continue__p"><Play size={18} fill="currentColor" /></span>
          </button>
          <div className="am-label">最近播放</div>
          <div className="bl-list">
            {tracks.map((track) => (
              <TrackRow
                key={track.id}
                track={track}
                current={player.currentTrack?.id === track.id}
                playing={player.isPlaying}
                onPlay={() => player.playNow(track)}
                onMore={() => openMenu(track)}
              />
            ))}
          </div>
        </>
      )}
    </Page>
  )
}
