import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { AnimatePresence } from 'framer-motion'
import {
  Check,
  Download,
  Ellipsis,
  FolderPlus,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Music,
  Pencil,
  Play,
  Plus,
  SkipForward,
  Trash2,
} from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { useBackHandler } from '@/hooks/useBackHandler'
import { useAddToPlaylist } from '@/contexts/AddToPlaylistContext'
import PlaylistDialog from '@/components/PlaylistDialog'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import ListActions from '@/components/bili/ListActions'
import { confirmAction } from '@/components/bili/Confirm'
import { Btn, Cover, Empty, Page, PageHeader, Sheet, TrackRow } from '@/components/bili/ui'
import { canDownload, startDownload } from '@/services/downloads'
import {
  addFavoriteTracks,
  createPlaylist,
  deletePlaylist,
  getPlaylist,
  loadPlaylists,
  PLAYLISTS_CHANGED_EVENT,
  removeTracksFromPlaylist,
  updatePlaylist,
} from '@/utils/storage'
import type { Playlist } from '@/types'

export default function Playlists() {
  const { playlistId } = useParams()
  return playlistId ? <PlaylistDetail key={playlistId} playlistId={playlistId} /> : <PlaylistOverview />
}

function PlaylistOverview() {
  const [playlists, setPlaylists] = useState<Playlist[]>(() => loadPlaylists())
  const [creating, setCreating] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    const sync = () => setPlaylists(loadPlaylists())
    window.addEventListener(PLAYLISTS_CHANGED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(PLAYLISTS_CHANGED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  const handleCreate = (input: { name: string; description?: string }) => {
    const playlist = createPlaylist(input)
    setCreating(false)
    navigate(`/playlists/${playlist.id}`)
  }

  const createButton = (
    <Btn primary small onClick={() => setCreating(true)}>
      <Plus size={13} />新建歌单
    </Btn>
  )

  return (
    <Page>
      <PageHeader
        title="我的歌单"
        subtitle={playlists.length ? `${playlists.length} 个` : undefined}
        backTo="/mine"
        actions={createButton}
      />

      {playlists.length === 0 ? (
        <Empty
          icon={<ListMusic size={22} />}
          title="还没有歌单"
          desc="新建歌单后，可以把它当作一份长期维护的歌单。"
          action={createButton}
        />
      ) : (
        <div className="bl-grid">
          {playlists.map(playlist => {
            const cover = playlist.coverUrl || playlist.tracks[0]?.coverUrl
            return (
              <button
                key={playlist.id}
                type="button"
                className="bl-card bl-card--pl"
                onClick={() => navigate(`/playlists/${playlist.id}`)}
              >
                <Cover src={cover} plain />
                <div className="bl-card__bd">
                  <div className="bl-card__tt">{playlist.name}</div>
                  <div className="bl-card__mt">
                    {playlist.tracks.length} 首歌曲
                    {playlist.description ? ` · ${playlist.description}` : ''}
                  </div>
                </div>
              </button>
            )
          })}
        </div>
      )}

      <AnimatePresence>
        {creating && (
          <PlaylistDialog onClose={() => setCreating(false)} onSubmit={handleCreate} />
        )}
      </AnimatePresence>
    </Page>
  )
}

function PlaylistDetail({ playlistId }: { playlistId: string }) {
  const [playlist, setPlaylist] = useState<Playlist | null>(() => getPlaylist(playlistId))
  const [editing, setEditing] = useState(false)
  const [metaEditing, setMetaEditing] = useState(false)
  const [metaMenuOpen, setMetaMenuOpen] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [downloadProgress, setDownloadProgress] = useState<{ processed: number; total: number } | null>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const player = usePlayer()
  const { openAddTracksToPlaylist } = useAddToPlaylist()
  const { openMenu } = useTrackMenu()
  const navigate = useNavigate()

  useEffect(() => {
    const sync = () => setPlaylist(getPlaylist(playlistId))
    sync()
    window.addEventListener(PLAYLISTS_CHANGED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(PLAYLISTS_CHANGED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [playlistId])

  const tracks = playlist?.tracks || []
  const selectedTracks = useMemo(
    () => [...new Map(tracks.filter(track => selectedIds.has(track.id)).map(track => [track.id, track])).values()],
    [tracks, selectedIds],
  )
  const updatedText = useMemo(() => {
    if (!playlist?.updatedAt) return ''
    return new Date(playlist.updatedAt).toLocaleDateString('zh-CN')
  }, [playlist?.updatedAt])

  if (!playlist) {
    return (
      <Page>
        <PageHeader title="歌单" backTo="/playlists" />
        <Empty icon={<ListMusic size={22} />} title="歌单不存在" desc="这个歌单可能已经被删除。" />
      </Page>
    )
  }

  const finishEditing = () => {
    setSelectedIds(new Set())
    setEditing(false)
  }

  // 返回键先退出多选状态，而不是退回上一个页面
  useBackHandler(finishEditing, editing)

  const handleDelete = async () => {
    const ok = await confirmAction({
      title: `删除歌单「${playlist.name}」？`,
      desc: '歌单里的歌曲不会被删除。',
      confirmLabel: '删除',
      danger: true,
    })
    if (!ok) return
    deletePlaylist(playlist.id)
    navigate('/playlists')
  }

  const handleSaveMeta = (input: { name: string; description?: string }) => {
    const updated = { ...playlist, name: input.name, description: input.description, updatedAt: new Date().toISOString() }
    updatePlaylist(updated)
    setPlaylist(updated)
    setMetaEditing(false)
  }

  const removeTracks = (ids: string[]) => {
    const updated = removeTracksFromPlaylist(playlist.id, ids)
    setPlaylist(updated)
    setSelectedIds(prev => {
      const next = new Set(prev)
      ids.forEach(id => next.delete(id))
      return next
    })
  }

  const likeSelected = () => {
    try {
      const count = addFavoriteTracks(selectedTracks)
      player.showToast(count ? `已将 ${count} 首加入我喜欢` : '选中的歌曲已全部喜欢')
    } catch (error) {
      player.showToast(error instanceof Error ? error.message : '保存喜欢列表失败，请重试')
    }
  }

  const downloadSelected = async () => {
    const batch = selectedTracks
    if (!batch.length || downloadProgress || !canDownload()) return
    let queued = 0
    let failed = 0
    setDownloadProgress({ processed: 0, total: batch.length })
    try {
      for (const [index, track] of batch.entries()) {
        try {
          if (await startDownload(track)) queued++
        } catch {
          failed++
        }
        setDownloadProgress({ processed: index + 1, total: batch.length })
      }
      const skipped = batch.length - queued - failed
      const result = [`已加入下载 ${queued} 首`]
      if (skipped) result.push(`跳过 ${skipped} 首`)
      if (failed) result.push(`${failed} 首未能加入`)
      player.showToast(result.join('，'))
    } finally {
      setDownloadProgress(null)
    }
  }

  const allSelected = tracks.length > 0 && tracks.every(track => selectedIds.has(track.id))
  const toggleAll = () => {
    setSelectedIds(allSelected ? new Set() : new Set(tracks.map(track => track.id)))
  }
  const toggleSelected = (trackId: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev)
      if (next.has(trackId)) next.delete(trackId)
      else next.add(trackId)
      return next
    })
  }

  const hasSelection = selectedTracks.length > 0

  return (
    <Page>
      <PageHeader
        title={playlist.name}
        subtitle={`${tracks.length} 首`}
        backTo="/playlists"
        actions={(
          <button
            type="button"
            className="bl-more"
            aria-label="更多操作"
            onClick={() => setMetaMenuOpen(true)}
          >
            <Ellipsis size={18} />
          </button>
        )}
      />

      <div className="bl-pl-hd">
        <Cover src={playlist.coverUrl || tracks[0]?.coverUrl} shape="md" plain />
        <div className="bl-pl-hd__main">
          <div className="bl-pl-hd__mt">
            {playlist.description ? `${playlist.description} · ` : ''}
            {tracks.length} 首歌曲{updatedText ? ` · 更新于 ${updatedText}` : ''}
          </div>
          <div className="bl-pl-hd__acts">
            <ListActions tracks={tracks} />
          </div>
        </div>
      </div>

      {tracks.length === 0 ? (
        <Empty icon={<Music size={22} />} title="歌单是空的" desc="歌单已经保存，之后可以把歌曲加进来。" />
      ) : (
        <>
          <div className="bl-editbar">
            <span className="bl-editbar__count">
              {editing ? `已选择 ${selectedTracks.length} 首` : `${tracks.length} 首歌曲`}
            </span>
            <span className="bl-editbar__spacer" />
            {editing && (
              <button type="button" className="bl-btn bl-btn--sm" onClick={toggleAll}>
                {allSelected ? <Check size={13} /> : null}{allSelected ? '取消全选' : '全选'}
              </button>
            )}
            <button
              type="button"
              className={`bl-btn bl-btn--sm ${editing ? 'bl-btn--pri' : ''}`}
              onClick={() => (editing ? finishEditing() : setEditing(true))}
            >
              {editing ? '完成' : '选择'}
            </button>
          </div>

          {editing && (
            <div className="bl-selops">
              <button
                type="button"
                onClick={downloadSelected}
                disabled={!hasSelection || Boolean(downloadProgress) || !canDownload()}
                title={canDownload() ? '下载选中的歌曲' : '请在 Android 或 Windows 客户端中下载'}
              >
                {downloadProgress ? <Loader2 size={14} className="bl-spin" /> : <Download size={14} />}
                {downloadProgress ? `准备下载 ${downloadProgress.processed}/${downloadProgress.total}` : '下载'}
              </button>
              <button
                type="button"
                disabled={!hasSelection}
                onClick={() => openAddTracksToPlaylist(selectedTracks, `${playlist.name}精选`, '添加到歌单')}
              >
                <FolderPlus size={14} />添加到歌单
              </button>
              <button type="button" disabled={!hasSelection} onClick={() => player.addTracksToQueue(selectedTracks)}>
                <ListPlus size={14} />加入队列
              </button>
              <button type="button" disabled={!hasSelection} onClick={() => setMoreOpen(true)}>
                <Ellipsis size={14} />更多
              </button>
            </div>
          )}

          <div className="bl-list">
            {tracks.map((track, index) => (
              <TrackRow
                key={track.id + String(index)}
                track={track}
                index={index + 1}
                selecting={editing}
                selected={selectedIds.has(track.id)}
                current={player.currentTrack?.id === track.id}
                playing={player.isPlaying}
                onPlay={() => (editing ? toggleSelected(track.id) : player.playNow(track))}
                onMore={editing ? undefined : () => openMenu(track, {
                  context: 'playlist',
                  onRemove: () => removeTracks([track.id]),
                })}
              />
            ))}
          </div>
        </>
      )}

      <Sheet open={metaMenuOpen} title="歌单操作" onClose={() => setMetaMenuOpen(false)}>
        <button
          type="button"
          className="bl-act-row"
          onClick={() => { setMetaMenuOpen(false); setMetaEditing(true) }}
        >
          <span className="bl-act-row__ic"><Pencil size={20} /></span>
          <span className="bl-act-row__body">编辑歌单信息</span>
        </button>
        <button
          type="button"
          className="bl-act-row is-danger"
          onClick={() => { setMetaMenuOpen(false); void handleDelete() }}
        >
          <span className="bl-act-row__ic"><Trash2 size={20} /></span>
          <span className="bl-act-row__body">删除歌单</span>
        </button>
      </Sheet>

      <Sheet open={moreOpen} title={`已选择 ${selectedTracks.length} 首`} onClose={() => setMoreOpen(false)}>
        <button
          type="button"
          className="bl-act-row"
          onClick={() => { setMoreOpen(false); player.playTracksNext(selectedTracks) }}
        >
          <span className="bl-act-row__ic"><SkipForward size={20} /></span>
          <span className="bl-act-row__body">接下来播放</span>
        </button>
        <button
          type="button"
          className="bl-act-row"
          onClick={() => { setMoreOpen(false); player.playAll(selectedTracks); finishEditing() }}
        >
          <span className="bl-act-row__ic"><Play size={20} /></span>
          <span className="bl-act-row__body">播放选中</span>
        </button>
        <button
          type="button"
          className="bl-act-row"
          onClick={() => { setMoreOpen(false); likeSelected() }}
        >
          <span className="bl-act-row__ic"><Heart size={20} /></span>
          <span className="bl-act-row__body">批量喜欢</span>
        </button>
        <button
          type="button"
          className="bl-act-row is-danger"
          onClick={() => {
            setMoreOpen(false)
            removeTracks(selectedTracks.map(track => track.id))
            finishEditing()
          }}
        >
          <span className="bl-act-row__ic"><Trash2 size={20} /></span>
          <span className="bl-act-row__body">移出歌单</span>
        </button>
      </Sheet>

      <AnimatePresence>
        {metaEditing && (
          <PlaylistDialog
            mode="edit"
            initialName={playlist.name}
            initialDescription={playlist.description || ''}
            onClose={() => setMetaEditing(false)}
            onSubmit={handleSaveMeta}
          />
        )}
      </AnimatePresence>
    </Page>
  )
}
