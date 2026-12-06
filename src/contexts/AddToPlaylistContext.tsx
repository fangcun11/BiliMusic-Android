import { AnimatePresence, motion } from 'framer-motion'
import { Check, FolderPlus, Music, X } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import PlaylistDialog from '@/components/PlaylistDialog'
import { usePlayer } from '@/contexts/PlayerContext'
import { useBackHandler } from '@/hooks/useBackHandler'
import { addTracksToPlaylist, createPlaylist, loadPlaylists, PLAYLISTS_CHANGED_EVENT } from '@/utils/storage'
import type { Playlist, Track } from '@/types'

type DialogTitle = '创建为歌单' | '添加到歌单'

interface AddToPlaylistContextValue {
  openAddToPlaylist: (track: Track) => void
  openAddTracksToPlaylist: (tracks: Track[], suggestedName: string, title?: DialogTitle) => void
}

const AddToPlaylistContext = createContext<AddToPlaylistContextValue | null>(null)

export function AddToPlaylistProvider({ children }: { children: ReactNode }) {
  const [selection, setSelection] = useState<{ tracks: Track[]; suggestedName?: string; title: DialogTitle } | null>(null)
  const [playlists, setPlaylists] = useState<Playlist[]>(() => loadPlaylists())
  const [creating, setCreating] = useState(false)
  const { showToast } = usePlayer()
  const track = selection?.tracks[0]
  const bulk = selection?.suggestedName !== undefined
  const title = selection?.title ?? '添加到歌单'

  useEffect(() => {
    const sync = () => setPlaylists(loadPlaylists())
    window.addEventListener(PLAYLISTS_CHANGED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(PLAYLISTS_CHANGED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  const close = useCallback(() => {
    setSelection(null)
    setCreating(false)
  }, [])

  // 返回键关掉「选择歌单」弹层；新建歌单子弹窗自己也会注册，优先于本层
  useBackHandler(close, Boolean(selection))

  const openAddToPlaylist = useCallback((nextTrack: Track) => {
    setPlaylists(loadPlaylists())
    setCreating(false)
    setSelection({ tracks: [nextTrack], title: '添加到歌单' })
  }, [])

  const openAddTracksToPlaylist = useCallback((tracks: Track[], suggestedName: string, title: DialogTitle = '创建为歌单') => {
    if (!tracks.length) return
    setPlaylists(loadPlaylists())
    setCreating(false)
    setSelection({ tracks, suggestedName, title })
  }, [])

  const choose = (playlist: Playlist) => {
    if (!selection) return
    try {
      const count = addTracksToPlaylist(playlist.id, selection.tracks)
      showToast(count ? `已添加 ${count} 首到「${playlist.name}」` : '这些歌曲已在歌单中')
      close()
    } catch (error) {
      showToast(error instanceof Error ? error.message : '添加歌曲失败，请重试')
    }
  }

  const create = (input: { name: string; description?: string }) => {
    if (!selection) return
    try {
      const playlist = createPlaylist({ ...input, tracks: selection.tracks })
      showToast(`已创建「${playlist.name}」，包含 ${playlist.tracks.length} 首歌曲`)
      close()
    } catch (error) {
      showToast(error instanceof Error ? error.message : '创建歌单失败，请重试')
    }
  }

  return (
    <AddToPlaylistContext.Provider value={{ openAddToPlaylist, openAddTracksToPlaylist }}>
      {children}
      <AnimatePresence>
        {selection && track && !creating && (
          <motion.div
            key="choose-playlist"
            className="add-playlist-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onMouseDown={close}
          >
            <motion.div
              className="add-playlist-popover"
              role="dialog"
              aria-label={title}
              initial={{ opacity: 0, y: 14, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 14, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 360, damping: 30 }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="add-playlist-popover__head">
                <div>
                  <h3>{title}</h3>
                </div>
                <button type="button" onClick={close} aria-label="关闭">
                  <X size={17} />
                </button>
              </div>

              <div className="add-playlist-track">
                <div>{track.coverUrl ? <img src={track.coverUrl} alt="" /> : <Music size={20} />}</div>
                <span>
                  <strong>{bulk ? selection.suggestedName : track.title}</strong>
                  <small>{bulk ? `${selection.tracks.length} 首歌曲` : track.artist}</small>
                </span>
              </div>

              <div className="add-playlist-list">
                <button type="button" onClick={() => setCreating(true)}>
                  <span><strong>新建歌单</strong></span>
                  <FolderPlus size={17} />
                </button>
                {playlists.map((playlist) => {
                  const ids = new Set(playlist.tracks.map(item => item.id))
                  const already = selection.tracks.every(item => ids.has(item.id))
                  return (
                    <button key={playlist.id} type="button" onClick={() => choose(playlist)}>
                      <span>
                        <strong>{playlist.name}</strong>
                        <small>{playlist.tracks.length} 首歌曲</small>
                      </span>
                      {already && <Check size={16} />}
                    </button>
                  )
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
        {selection && creating && (
          <PlaylistDialog key="new-playlist" initialName={selection.suggestedName}
            onClose={() => setCreating(false)} onSubmit={create} />
        )}
      </AnimatePresence>
    </AddToPlaylistContext.Provider>
  )
}

export function useAddToPlaylist() {
  const ctx = useContext(AddToPlaylistContext)
  if (!ctx) throw new Error('useAddToPlaylist must be used within AddToPlaylistProvider')
  return ctx
}
