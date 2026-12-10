import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, Download, Heart, History, ListMusic, ListPlus, Music, RefreshCw, Trash2, X } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { useDownloads } from '@/hooks/useDownloads'
import { useRouteActive } from '@/contexts/RouteActiveContext'
import { cancelDownload, refreshDownloads, startDownload } from '@/services/downloads'
import ListActions from '@/components/bili/ListActions'
import { confirmAction } from '@/components/bili/Confirm'
import { Empty, Page, PageHeader, RowSkeleton, Spinner } from '@/components/bili/ui'
import { formatBytes, formatDuration } from '@/utils/format'
import { loadFavoriteTracks, loadPlaylists } from '@/utils/storage'
import type { DownloadRecord } from '@/types/downloads'

const stateText: Record<DownloadRecord['state'], string> = {
  preparing: '正在解析音源',
  queued: '等待下载',
  downloading: '正在下载',
  paused: '等待网络或系统调度',
  completed: '已下载',
  failed: '下载失败',
  cancelled: '已取消',
}

type TabId = 'all' | 'completed' | 'tasks'

export default function Downloads() {
  const records = useDownloads()
  const player = usePlayer()
  const navigate = useNavigate()
  const active = useRouteActive()
  const [favCount, setFavCount] = useState(() => loadFavoriteTracks().length)
  const [playlistCount, setPlaylistCount] = useState(() => loadPlaylists().length)
  const [tab, setTab] = useState<TabId>('all')
  const [refreshing, setRefreshing] = useState(false)
  // 首次拿到本地文件清单前先铺骨架，避免空态闪一下再出现列表
  const [ready, setReady] = useState(false)

  // 页面保活后不会重新挂载：回到这个 tab 时重新读一次数量
  useEffect(() => {
    if (!active) return
    setFavCount(loadFavoriteTracks().length)
    setPlaylistCount(loadPlaylists().length)
  }, [active])

  const complete = records.filter(record => record.state === 'completed')
  const visible = records.filter(record => (
    tab === 'all' ? true : tab === 'completed' ? record.state === 'completed' : record.state !== 'completed'
  ))

  const report = (error: unknown) => player.showToast(error instanceof Error ? error.message : '操作失败，请重试')

  const refresh = async () => {
    setRefreshing(true)
    try {
      await refreshDownloads()
    } catch (error) {
      report(error)
    } finally {
      setRefreshing(false)
    }
  }

  useEffect(() => {
    void refreshDownloads().catch(report).finally(() => setReady(true))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <Page>
      <PageHeader
        showBack={false}
        title="资料库"
        actions={(
          <button
            type="button"
            className="bl-more"
            aria-label="刷新"
            onClick={() => void refresh()}
            disabled={refreshing}
          >
            {refreshing ? <Spinner size={17} /> : <RefreshCw size={17} />}
          </button>
        )}
      />

      <div className="am-bento">
        <button type="button" className="am-bento__hero" onClick={() => navigate('/recent')}>
          {player.currentTrack?.coverUrl
            ? <img src={player.currentTrack.coverUrl} alt="" />
            : <span className="am-bento__blank" />}
          <span className="am-bento__shade" />
          <span className="am-bento__hero-txt">
            <History size={22} />
            <span>最近播放</span>
            <b>{player.currentTrack ? '继续聆听' : '开始聆听'}</b>
          </span>
        </button>
        <div className="am-bento__col">
          <button type="button" className="am-bento__tile am-bento__tile--fav" onClick={() => navigate('/favorites')}>
            <Heart size={22} />
            <b>我喜欢</b>
            <span>{favCount} 首</span>
          </button>
          <div className="am-bento__pair">
            <button type="button" className="am-bento__tile" onClick={() => navigate('/playlists')}>
              <ListMusic size={22} />
              <b>歌单</b>
              <span>{playlistCount} 个</span>
            </button>
            <button type="button" className="am-bento__tile" onClick={() => setTab('all')}>
              <Music size={22} />
              <b>本地</b>
              <span>{complete.length} 首</span>
            </button>
          </div>
        </div>
      </div>

      <div className="am-label">本地音乐</div>

      <div className="bl-dl-tabs" role="tablist" aria-label="本地音乐分类">
        {([['all', '全部'], ['completed', '已下载'], ['tasks', '下载任务']] as [TabId, string][]).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? 'is-on' : ''}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {complete.length > 0 && tab !== 'tasks' && (
        <div className="bl-sec">
          <h2 className="bl-sec__t"><span>可离线播放</span><em className="bl-sec__cnt">{complete.length} 首</em></h2>
          <div className="bl-sec__acts">
            <ListActions tracks={complete.map(record => record.track)} />
          </div>
        </div>
      )}

      {!ready && !visible.length ? (
        <RowSkeleton rows={5} />
      ) : !visible.length ? (
        <Empty
          icon={tab === 'tasks' ? <Download size={22} /> : <Music size={22} />}
          title={tab === 'tasks' ? '暂无下载任务' : '还没有本地音乐'}
          desc={tab === 'tasks' ? '在歌曲菜单或播放页点下载，完成后即可离线播放。' : '在歌曲菜单点下载后会出现在这里，完成后即可离线播放。'}
          action={tab === 'tasks' ? undefined : (
            <>
              <button type="button" className="bl-btn bl-btn--pri" onClick={() => navigate('/search')}>去搜索</button>
            </>
          )}
        />
      ) : visible.map(record => (
        <DownloadRow
          key={record.id}
          record={record}
          onPlay={() => player.playNow(record.track)}
          onEnqueue={() => player.addToQueue(record.track)}
          report={report}
        />
      ))}
    </Page>
  )
}

function DownloadRow({
  record,
  onPlay,
  onEnqueue,
  report,
}: {
  record: DownloadRecord
  onPlay: () => void
  onEnqueue: () => void
  report: (error: unknown) => void
}) {
  const received = record.parts.reduce((sum, part) => sum + part.received, 0)
  const done = record.parts.filter(part => part.state === 'completed').length
  const progress = record.parts.length
    ? record.parts.reduce((sum, part) => sum + (part.state === 'completed' ? 1 : part.total > 0 ? part.received / part.total : 0), 0) / record.parts.length * 100
    : 0
  const active = ['preparing', 'queued', 'downloading', 'paused'].includes(record.state)
  const completed = record.state === 'completed'

  const handleDelete = async () => {
    const ok = await confirmAction({
      title: `删除“${record.track.title}”的下载文件？`,
      desc: '歌单和喜欢列表会保留。',
      confirmLabel: '删除',
      danger: true,
    })
    if (!ok) return
    void cancelDownload(record.id, true).catch(report)
  }

  return (
    <article className="bl-dl-row">
      <div className="bl-cv bl-cv--sq bl-cv--plain">
        {record.track.coverUrl ? <img src={record.track.coverUrl} alt="" /> : <Music size={20} />}
      </div>
      <div className="bl-dl-row__main">
        <div className="bl-dl-row__tt">{record.track.title}</div>
        <div className="bl-dl-row__mt">{record.track.artist} · {formatDuration(record.track.duration)}</div>
        <div className="bl-dl-row__st">
          {stateText[record.state]} · {formatBytes(received)}
          {record.parts.length > 1 ? ` · ${done}/${record.parts.length} 个分 P` : ''}
        </div>
        {active && (
          <div className="bl-dl-bar"><i style={{ width: `${progress.toFixed(1)}%` }} /></div>
        )}
        {record.error && <div className="bl-dl-row__err">{record.error}</div>}
      </div>
      <div className="bl-dl-row__acts">
        {completed && (
          <>
            <button type="button" aria-label="播放" title="播放" onClick={onPlay}><Check size={18} /></button>
            <button type="button" aria-label="加入播放队列" title="加入播放队列" onClick={onEnqueue}><ListPlus size={18} /></button>
          </>
        )}
        {(record.state === 'failed' || record.state === 'cancelled') && (
          <button
            type="button"
            aria-label="重试下载"
            title="重试下载"
            onClick={() => { void startDownload(record.track).catch(report) }}
          >
            <RefreshCw size={18} />
          </button>
        )}
        {active ? (
          <button
            type="button"
            aria-label="取消下载"
            title="取消下载"
            onClick={() => { void cancelDownload(record.id).catch(report) }}
          >
            <X size={18} />
          </button>
        ) : (
          <button
            type="button"
            className="is-danger"
            aria-label="删除下载"
            title="删除下载"
            onClick={() => { void handleDelete() }}
          >
            <Trash2 size={18} />
          </button>
        )}
      </div>
    </article>
  )
}
