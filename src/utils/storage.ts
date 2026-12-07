import type { AppSettings, Playlist, Tombstone, Track } from '@/types'
import { readStoredItem, writeStoredItem } from '@/utils/persistentStorage'
import { DEFAULT_MOBILE_TABS, normalizeMobileTabs } from '@/utils/mobileTabs'

const RECENT_KEY = 'bilimusic_recent'
const FAVORITES_KEY = 'bilimusic_favorites'
const PLAYLISTS_KEY = 'bilimusic_playlists'
const PLAYLIST_TOMBSTONES_KEY = 'bilimusic_playlists_deleted'
const FAVORITE_TOMBSTONES_KEY = 'bilimusic_favorites_deleted'
const SETTINGS_KEY = 'bilimusic_settings'
const SEARCH_HISTORY_KEY = 'bilimusic_search_history'
export const PLAYLISTS_CHANGED_EVENT = 'bilimusic:playlists-changed'
export const FAVORITES_CHANGED_EVENT = 'bilimusic:favorites-changed'
export const SETTINGS_CHANGED_EVENT = 'bilimusic:settings-changed'

export function loadSearchHistory(): string[] {
  try {
    const parsed: unknown = JSON.parse(readStoredItem(SEARCH_HISTORY_KEY) || '[]')
    if (!Array.isArray(parsed)) return []
    return [...new Set(parsed.filter((item): item is string => typeof item === 'string')
      .map(item => item.trim()).filter(Boolean))].slice(0, 10)
  } catch { return [] }
}

export function addSearchHistory(keyword: string): string[] {
  const normalized = keyword.trim()
  const history = loadSearchHistory()
  if (!normalized) return history
  const next = [normalized, ...history.filter(item => item !== normalized)].slice(0, 10)
  try {
    writeStoredItem(SEARCH_HISTORY_KEY, JSON.stringify(next))
  } catch { /* Keep searching if persistent storage is unavailable. */ }
  return next
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  mobileTabs: [...DEFAULT_MOBILE_TABS],
  sidebarState: 'auto',
  playQuality: '高品质',
  downloadQuality: '高品质',
  downloadDir: '',
  autoPlay: true,
  showLyrics: false,
  autoCache: false,
  cacheLimitMb: 1024,
  transitionFade: false,
  transitionSeconds: 3,
  fxEnabled: false,
  eqPreset: 'flat',
  eqBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  boostDb: 0,
  playbackRate: 1,
}

function notifySettingsChanged() {
  window.dispatchEvent(new CustomEvent(SETTINGS_CHANGED_EVENT))
}

export function loadRecentTracks(): Track[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY)
    return raw ? JSON.parse(raw) : []
  } catch { return [] }
}

export function saveRecentTracks(tracks: Track[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(tracks.slice(0, 50)))
  } catch { /* ignore */ }
}

export function addRecentTrack(track: Track) {
  const recent = loadRecentTracks().filter(t => t.id !== track.id)
  recent.unshift({ ...track, isLiked: track.isLiked })
  saveRecentTracks(recent)
}

export function loadFavoriteTracks(): Track[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY)
    return raw ? JSON.parse(raw) : []
  } catch { return [] }
}

export function saveFavoriteTracks(tracks: Track[]) {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(tracks))
    window.dispatchEvent(new CustomEvent(FAVORITES_CHANGED_EVENT))
    return true
  } catch { return false }
}

export function addFavoriteTracks(tracks: Track[]): number {
  const favorites = loadFavoriteTracks()
  const likedAt = new Date().toISOString()
  const added = collectNewTracks(tracks, favorites).map(track => ({ ...track, isLiked: true, likedAt }))
  if (!added.length) return 0
  const addedIds = new Set(added.map(track => track.id))
  if (!saveFavoriteTracks([...added, ...favorites])) throw Error('保存喜欢列表失败，请重试')
  saveFavoriteTombstones(loadFavoriteTombstones().filter(item => !addedIds.has(item.id)))
  return added.length
}

export function toggleFavoriteTrack(track: Track): Track[] {
  const favs = loadFavoriteTracks()
  const idx = favs.findIndex(t => t.id === track.id)
  if (idx >= 0) {
    favs.splice(idx, 1)
    addTombstone(FAVORITE_TOMBSTONES_KEY, track.id) // 取消收藏 → 记墓碑
  } else {
    favs.unshift({ ...track, isLiked: true, likedAt: new Date().toISOString() })
    removeTombstone(FAVORITE_TOMBSTONES_KEY, track.id) // 重新收藏 → 清墓碑
  }
  saveFavoriteTracks(favs)
  return favs
}

// 从收藏移除并记墓碑（供收藏页删除使用，确保同步不复活）
export function removeFavoriteTrack(id: string): Track[] {
  const favs = loadFavoriteTracks().filter(t => t.id !== id)
  addTombstone(FAVORITE_TOMBSTONES_KEY, id)
  saveFavoriteTracks(favs)
  return favs
}

function notifyPlaylistsChanged() {
  window.dispatchEvent(new CustomEvent(PLAYLISTS_CHANGED_EVENT))
}

function createId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return `playlist_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
}

// ===== 删除墓碑（云同步用）=====
function loadTombstones(key: string): Tombstone[] {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}
function saveTombstones(key: string, list: Tombstone[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch {
    /* ignore */
  }
}
function addTombstone(key: string, id: string): void {
  const list = loadTombstones(key).filter((t) => t.id !== id)
  list.push({ id, deletedAt: new Date().toISOString() })
  saveTombstones(key, list)
}
function removeTombstone(key: string, id: string): void {
  saveTombstones(key, loadTombstones(key).filter((t) => t.id !== id))
}
export function loadPlaylistTombstones(): Tombstone[] {
  return loadTombstones(PLAYLIST_TOMBSTONES_KEY)
}
export function savePlaylistTombstones(list: Tombstone[]): void {
  saveTombstones(PLAYLIST_TOMBSTONES_KEY, list)
}
export function loadFavoriteTombstones(): Tombstone[] {
  return loadTombstones(FAVORITE_TOMBSTONES_KEY)
}
export function saveFavoriteTombstones(list: Tombstone[]): void {
  saveTombstones(FAVORITE_TOMBSTONES_KEY, list)
}

export function loadPlaylists(): Playlist[] {
  try {
    const raw = localStorage.getItem(PLAYLISTS_KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

export function savePlaylists(playlists: Playlist[]) {
  try {
    localStorage.setItem(PLAYLISTS_KEY, JSON.stringify(playlists))
    notifyPlaylistsChanged()
    return true
  } catch {
    return false
  }
}

function collectNewTracks(tracks: Track[], existing: Track[] = []): Track[] {
  const seen = new Set(existing.map(track => track.id))
  return tracks.filter(track => {
    if (seen.has(track.id)) return false
    seen.add(track.id)
    return true
  })
}

export function createPlaylist(input: { name: string; description?: string; coverUrl?: string; tracks?: Track[] }): Playlist {
  const now = new Date().toISOString()
  const tracks = collectNewTracks(input.tracks ?? [])
  const playlist: Playlist = {
    id: createId(),
    name: input.name.trim(),
    description: input.description?.trim() || '',
    coverUrl: input.coverUrl?.trim() || tracks[0]?.coverUrl || '',
    tracks,
    createdAt: now,
    updatedAt: now,
  }
  if (!savePlaylists([playlist, ...loadPlaylists()]) && input.tracks) throw Error('保存歌单失败，请重试')
  return playlist
}

export function getPlaylist(id: string): Playlist | null {
  return loadPlaylists().find(p => p.id === id) || null
}

export function updatePlaylist(updated: Playlist): void {
  const playlists = loadPlaylists()
  savePlaylists(playlists.map(p => p.id === updated.id ? { ...updated, updatedAt: new Date().toISOString() } : p))
}

export function deletePlaylist(id: string): void {
  addTombstone(PLAYLIST_TOMBSTONES_KEY, id) // 记墓碑，避免同步后被对端复活
  savePlaylists(loadPlaylists().filter(p => p.id !== id))
}

export function addTracksToPlaylist(playlistId: string, tracks: Track[]): number {
  const playlists = loadPlaylists()
  const playlist = playlists.find(item => item.id === playlistId)
  if (!playlist) throw Error('该歌单已不存在，请选择其他歌单')
  const added = collectNewTracks(tracks, playlist.tracks)
  if (!added.length) return 0

  const updated: Playlist = {
    ...playlist,
    coverUrl: playlist.coverUrl || added[0].coverUrl,
    tracks: [...playlist.tracks, ...added],
    updatedAt: new Date().toISOString(),
  }
  if (!savePlaylists(playlists.map(item => item.id === playlistId ? updated : item))) throw Error('保存歌单失败，请重试')
  return added.length
}

export function loadAppSettings(): AppSettings {
  try {
    const raw = readStoredItem(SETTINGS_KEY)
    if (!raw) return DEFAULT_APP_SETTINGS
    const parsed = JSON.parse(raw)
    return { ...DEFAULT_APP_SETTINGS, ...parsed, mobileTabs: normalizeMobileTabs(parsed.mobileTabs) }
  } catch {
    return DEFAULT_APP_SETTINGS
  }
}

export function saveAppSettings(settings: AppSettings) {
  try {
    writeStoredItem(SETTINGS_KEY, JSON.stringify(settings))
    notifySettingsChanged()
  } catch {
    // ignore
  }
}

export function updateAppSettings(patch: Partial<AppSettings>): AppSettings {
  const next = { ...loadAppSettings(), ...patch }
  next.mobileTabs = normalizeMobileTabs(next.mobileTabs)
  saveAppSettings(next)
  return next
}

export function createPlaylistsExport() {
  return {
    app: 'biliMusic',
    type: 'playlists',
    version: 1,
    exportedAt: new Date().toISOString(),
    playlists: loadPlaylists(),
  }
}

function isPlainPlaylist(value: unknown): value is Playlist {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<Playlist>
  return typeof item.name === 'string' && Array.isArray(item.tracks)
}

export function importPlaylistsFromText(text: string): { imported: number; skipped: number } {
  const parsed = JSON.parse(text)
  const incoming = Array.isArray(parsed) ? parsed : parsed?.playlists
  if (!Array.isArray(incoming)) {
    throw new Error('文件中没有找到歌单列表')
  }

  const now = new Date().toISOString()
  const existing = loadPlaylists()
  const existingIds = new Set(existing.map(playlist => playlist.id))
  const existingNames = new Set(existing.map(playlist => playlist.name.trim()))
  const imported: Playlist[] = []
  let skipped = 0

  for (const item of incoming) {
    if (!isPlainPlaylist(item)) {
      skipped += 1
      continue
    }

    const name = item.name.trim()
    if (!name) {
      skipped += 1
      continue
    }

    const id = item.id && !existingIds.has(item.id) ? item.id : createId()
    existingIds.add(id)
    const finalName = existingNames.has(name) ? `${name} 导入` : name
    existingNames.add(finalName)

    imported.push({
      id,
      name: finalName,
      description: item.description || '',
      coverUrl: item.coverUrl || item.tracks[0]?.coverUrl || '',
      tracks: item.tracks,
      createdAt: item.createdAt || now,
      updatedAt: now,
    })
  }

  if (imported.length > 0) {
    savePlaylists([...imported, ...existing])
  }

  return { imported: imported.length, skipped }
}

export function removeTracksFromPlaylist(playlistId: string, trackIds: string[]): Playlist | null {
  const ids = new Set(trackIds)
  if (ids.size === 0) return getPlaylist(playlistId)
  const playlists = loadPlaylists()
  let updatedPlaylist: Playlist | null = null
  const updated = playlists.map((playlist) => {
    if (playlist.id !== playlistId) return playlist
    updatedPlaylist = {
      ...playlist,
      tracks: playlist.tracks.filter(track => !ids.has(track.id)),
      updatedAt: new Date().toISOString(),
    }
    return updatedPlaylist
  })
  if (updatedPlaylist) savePlaylists(updated)
  return updatedPlaylist
}
