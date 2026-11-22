import { useEffect, useState } from 'react'
import { Download, FolderOpen, Music, RefreshCw, Trash2, X } from 'lucide-react'
import TrackListActions from '@/components/TrackListActions'
import { EnqueueButton } from '@/components/TrackActions'
import { isMobilePlatform } from '@/hooks/useIsMobile'
import {
  ActionButton,
  EmptyLibrary,
  MusicHero,
  MusicPageShell,
} from '@/components/AppleMusicPage'
import { useDownloads } from '@/hooks/useDownloads'
import { cancelDownload, openDownloadDirectory, refreshDownloads, startDownload } from '@/services/downloads'
import { usePlayer } from '@/contexts/PlayerContext'
import type { DownloadRecord } from '@/types/downloads'

const stateText: Record<DownloadRecord['state'], string> = {
  preparing: '正在解析音源', queued: '等待下载', downloading: '正在下载', paused: '等待网络或系统调度',
  completed: '已下载', failed: '下载失败', cancelled: '已取消',
}
function sizeText(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`
}

export default function Downloads() {
  const records = useDownloads()
  const player = usePlayer()
  const mobile = isMobilePlatform()
  const [tab, setTab] = useState<'all' | 'completed' | 'tasks'>('all')
  const [refreshing, setRefreshing] = useState(false)
  const complete = records.filter(record => record.state === 'completed')
  const visible = records.filter(record => tab === 'all' || (tab === 'completed' ? record.state === 'completed' : record.state !== 'completed'))
  const report = (error: unknown) => player.showToast(error instanceof Error ? error.message : '操作失败，请重试')
  const refresh = async () => {
    setRefreshing(true)
    try { await refreshDownloads() } catch (error) { report(error) } finally { setRefreshing(false) }
  }
  useEffect(() => { void refreshDownloads().catch(report) }, [])
  return <MusicPageShell>
    {!mobile && <MusicHero eyebrow="Downloads" title="本地下载" subtitle="下载喜欢的音乐，断网也能继续听。" tone="blue"
      action={<ActionButton tone="subtle" onClick={() => { void openDownloadDirectory().catch(report) }}><FolderOpen size={16} />打开目录</ActionButton>} />}
    <div className="local-library-heading">
      <div><h1>{mobile ? '本地' : '下载列表'}</h1><p>{complete.length} 首已下载 · 保存到{mobile ? ' Music/BiliMusic/' : '设置中的下载目录'}</p></div>
      <button type="button" className="local-library-icon" aria-label="刷新下载列表" onClick={refresh} disabled={refreshing}>
        <RefreshCw size={18} className={refreshing ? 'spin' : ''} />
      </button>
    </div>
    <div className="local-library-toolbar">
      <div className="local-library-tabs" role="tablist" aria-label="本地音乐分类">
        {([{ id: 'all', label: '全部' }, { id: 'completed', label: '已下载' }, { id: 'tasks', label: '下载任务' }] as const).map(item => (
          <button type="button" key={item.id} role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}>{item.label}</button>
        ))}
      </div>
      <TrackListActions tracks={visible.filter(record => record.state === 'completed').map(record => record.track)} />
    </div>
    {!visible.length ? <EmptyLibrary icon={<Download size={36} />} title={tab === 'tasks' ? '暂无下载任务' : '还没有本地音乐'}
      subtitle="在歌曲操作或播放详情页点击下载，完成后即可离线播放。" /> : (
      <div className="local-library-list">
        {visible.map(record => {
          const received = record.parts.reduce((sum, part) => sum + part.received, 0)
          const done = record.parts.filter(part => part.state === 'completed').length
          const progress = record.parts.length ? record.parts.reduce((sum, part) => sum + (part.state === 'completed' ? 1 : part.total > 0 ? part.received / part.total : 0), 0) / record.parts.length * 100 : 0
          const active = ['preparing', 'queued', 'downloading', 'paused'].includes(record.state)
          return <article key={record.id} className="local-library-row" data-state={record.state}>
            <button type="button" className="local-library-song" disabled={record.state !== 'completed'}
              onClick={() => player.playNow(record.track)} aria-label={`播放 ${record.track.title}`}>
              <span className="local-library-cover"><Music size={23} />{record.track.coverUrl && <img src={record.track.coverUrl} alt="" onError={event => { event.currentTarget.style.display = 'none' }} />}</span>
              <span className="local-library-song-text"><strong>{record.track.title}</strong><span>{record.track.artist}</span></span>
            </button>
            <div className="local-library-status">
              <span>{stateText[record.state]} · {sizeText(received)}{record.parts.length > 1 ? ` · ${done}/${record.parts.length} 个分 P` : ''}</span>
              {active && <progress aria-label={`${record.track.title} 下载进度`} max={100} value={progress} />}
              {record.error && <p>{record.error}</p>}
            </div>
            <div className="local-library-actions">
              {record.state === 'completed' && <EnqueueButton track={record.track} />}
              {(record.state === 'failed' || record.state === 'cancelled') && <button type="button" className="local-library-icon" aria-label={`重试下载 ${record.track.title}`}
                onClick={() => { void startDownload(record.track).catch(report) }}><RefreshCw size={18} /></button>}
              {active ? <button type="button" className="local-library-icon" aria-label={`取消下载 ${record.track.title}`}
                onClick={() => { void cancelDownload(record.id).catch(report) }}><X size={18} /></button>
                : <button type="button" className="local-library-icon" aria-label={`删除下载 ${record.track.title}`}
                  onClick={() => {
                    if (!window.confirm(`删除“${record.track.title}”的下载文件？歌单和收藏会保留。`)) return
                    if (player.currentTrack?.id === record.id) player.pause()
                    void cancelDownload(record.id, true).catch(report)
                  }}><Trash2 size={18} /></button>}
            </div>
          </article>
        })}
      </div>
    )}
  </MusicPageShell>
}
