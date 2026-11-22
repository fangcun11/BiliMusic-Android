import { Check, Download, Loader2 } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { useDownloadRecord } from '@/hooks/useDownloads'
import { canDownload, startDownload } from '@/services/downloads'
import type { Track } from '@/types'

export default function DownloadButton({ track, size = 16, className = 'track-action-button' }: { track: Track; size?: number; className?: string }) {
  const record = useDownloadRecord(track.id)
  const { showToast } = usePlayer()
  const busy = record && ['preparing', 'queued', 'downloading', 'paused'].includes(record.state)
  const complete = record?.state === 'completed'
  const title = complete ? '已下载' : busy ? '下载中，可在本地查看' : record?.state === 'failed' ? '重新下载' : '下载歌曲'
  return <button type="button" className={className} title={title} aria-label={title}
    disabled={Boolean(busy || complete) || !canDownload()}
    onClick={async event => {
      event.stopPropagation()
      try { await startDownload(track); showToast('已加入下载，可在本地查看进度') }
      catch (error) { showToast(error instanceof Error ? error.message : '无法开始下载') }
    }}>
    {complete ? <Check size={size} /> : busy ? <Loader2 size={size} className="spin" /> : <Download size={size} />}
  </button>
}
