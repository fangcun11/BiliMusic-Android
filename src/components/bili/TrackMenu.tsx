import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react'
import {
  Check,
  Download,
  FolderPlus,
  HeartOff,
  ListPlus,
  Loader2,
  SkipForward,
  Trash2,
} from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { useAddToPlaylist } from '@/contexts/AddToPlaylistContext'
import { useDownloadRecord } from '@/hooks/useDownloads'
import { canDownload, startDownload } from '@/services/downloads'
import { Sheet } from '@/components/bili/ui'
import { formatDuration } from '@/utils/format'
import type { Track } from '@/types'

export type TrackMenuContext = 'default' | 'favorites' | 'playlist' | 'queue'

interface OpenOptions {
  context?: TrackMenuContext
  onRemove?: () => void
}

interface TrackMenuValue {
  openMenu: (track: Track, options?: OpenOptions) => void
}

const TrackMenuCtx = createContext<TrackMenuValue | null>(null)

export function TrackMenuProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ track: Track; context: TrackMenuContext; onRemove?: () => void } | null>(null)

  const openMenu = useCallback((track: Track, options?: OpenOptions) => {
    setState({ track, context: options?.context || 'default', onRemove: options?.onRemove })
  }, [])

  const value = useMemo(() => ({ openMenu }), [openMenu])

  return (
    <TrackMenuCtx.Provider value={value}>
      {children}
      <Sheet
        open={Boolean(state)}
        title={state?.track.title || ''}
        subtitle={state ? `${state.track.artist} · ${formatDuration(state.track.duration)}` : undefined}
        onClose={() => setState(null)}
      >
        {state && (
          <MenuBody
            track={state.track}
            context={state.context}
            onRemove={state.onRemove}
            close={() => setState(null)}
          />
        )}
      </Sheet>
    </TrackMenuCtx.Provider>
  )
}

export function useTrackMenu(): TrackMenuValue {
  const ctx = useContext(TrackMenuCtx)
  if (!ctx) throw new Error('useTrackMenu must be used within TrackMenuProvider')
  return ctx
}

function MenuBody({
  track,
  context,
  onRemove,
  close,
}: {
  track: Track
  context: TrackMenuContext
  onRemove?: () => void
  close: () => void
}) {
  const player = usePlayer()
  const { openAddToPlaylist } = useAddToPlaylist()
  const record = useDownloadRecord(track.id)
  const busy = Boolean(record && ['preparing', 'queued', 'downloading', 'paused'].includes(record.state))
  const downloaded = record?.state === 'completed'
  const inQueue = player.queue.some(item => item.id === track.id)

  const run = (action: () => void) => {
    close()
    action()
  }

  return (
    <>
      <button type="button" className="bl-act-row" onClick={() => run(() => player.playNext(track))}>
        <span className="bl-act-row__ic"><SkipForward size={20} /></span>
        <span className="bl-act-row__body">设为下一首</span>
      </button>
      <button type="button" className="bl-act-row" onClick={() => run(() => player.addToQueue(track))}>
        <span className="bl-act-row__ic">{inQueue ? <Check size={20} /> : <ListPlus size={20} />}</span>
        <span className="bl-act-row__body">{inQueue ? '已在播放队列' : '加入播放队列'}</span>
      </button>
      <button type="button" className="bl-act-row" onClick={() => run(() => openAddToPlaylist(track))}>
        <span className="bl-act-row__ic"><FolderPlus size={20} /></span>
        <span className="bl-act-row__body">添加到歌单</span>
      </button>
      <button
        type="button"
        className="bl-act-row"
        disabled={busy || downloaded}
        onClick={() => run(() => {
          if (!canDownload()) { player.showToast('请在 Android 或 Windows 客户端中下载'); return }
          void startDownload(track)
            .then(() => player.showToast('已加入下载，可在本地查看进度'))
            .catch((error: unknown) => player.showToast(error instanceof Error ? error.message : '无法开始下载'))
        })}
        style={{ opacity: busy || downloaded ? 0.6 : 1 }}
      >
        <span className="bl-act-row__ic">
          {downloaded ? <Check size={20} /> : busy ? <Loader2 size={20} className="bl-spin" /> : <Download size={20} />}
        </span>
        <span className="bl-act-row__body">{downloaded ? '已下载' : busy ? '下载中' : '下载'}</span>
      </button>

      {context === 'favorites' && (
        <button
          type="button"
          className="bl-act-row is-danger"
          onClick={() => run(() => {
            player.toggleLike(track.id)
            player.showToast('已取消收藏')
          })}
        >
          <span className="bl-act-row__ic"><HeartOff size={20} /></span>
          <span className="bl-act-row__body">取消收藏</span>
        </button>
      )}

      {context === 'queue' && (
        <button
          type="button"
          className="bl-act-row is-danger"
          onClick={() => run(() => player.removeFromQueue(track.id))}
        >
          <span className="bl-act-row__ic"><Trash2 size={20} /></span>
          <span className="bl-act-row__body">从队列移除</span>
        </button>
      )}

      {context === 'playlist' && onRemove && (
        <button type="button" className="bl-act-row is-danger" onClick={() => run(onRemove)}>
          <span className="bl-act-row__ic"><Trash2 size={20} /></span>
          <span className="bl-act-row__body">移出歌单</span>
        </button>
      )}
    </>
  )
}
