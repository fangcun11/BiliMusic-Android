import { Capacitor, registerPlugin } from '@capacitor/core'

/**
 * 自动缓存（Android 私有目录）。
 *
 * 与「下载」是两条链路：下载写公共 Music/BiliMusic，属于用户可见的音乐资产；
 * 自动缓存只写 App 私有目录，按容量上限淘汰最久未播放的条目，卸载即清空。
 * 因此缓存文件可以放心删除，播放会自动回退到在线音源。
 */
export interface CacheFile {
  id: string
  size: number
  lastUsed: number
}

interface AutoCacheApi {
  enqueue(input: { id: string; url: string; mimeType?: string; limitBytes?: number }): Promise<{ id: string; state: string; size?: number }>
  touch(input: { id: string }): Promise<void>
  list(): Promise<{ files: CacheFile[]; total: number }>
  remove(input: { id: string }): Promise<void>
  trim(input: { limitBytes: number }): Promise<{ total: number }>
  clear(): Promise<void>
}

const nativeCache = registerPlugin<AutoCacheApi>('AutoCache')
const available = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'

const INDEX_TTL = 4000
let cachedIndex: { ids: Set<string>; at: number } | null = null

export const cacheAvailable = () => available()
export const cacheLimitBytes = (mb: number) => Math.max(64, Math.round(Number(mb) || 1024)) * 1024 * 1024
export const cacheUrl = (id: string | number) => `https://localhost/__cache/${id}`

export function invalidateCacheIndex() {
  cachedIndex = null
}

/** 已缓存的 cid 集合；4 秒内的重复查询走内存，避免切歌时反复跨桥。 */
export async function cachedIds(force = false): Promise<Set<string>> {
  if (!available()) return new Set()
  const now = Date.now()
  if (!force && cachedIndex && now - cachedIndex.at < INDEX_TTL) return cachedIndex.ids
  try {
    const result = await nativeCache.list()
    const ids = new Set((result.files || []).map(file => String(file.id)))
    cachedIndex = { ids, at: now }
    return ids
  } catch {
    cachedIndex = { ids: new Set(), at: now }
    return cachedIndex.ids
  }
}

export async function touchCached(id: string | number) {
  if (!available()) return
  try {
    await nativeCache.touch({ id: String(id) })
  } catch {
    // 统计失败不影响播放
  }
}

/** 后台缓存一段音轨；失败静默，下次播放会再试。 */
export async function enqueueCache(
  id: string | number,
  url: string,
  mimeType: string,
  limitBytes: number,
): Promise<boolean> {
  if (!available() || !url) return false
  try {
    const result = await nativeCache.enqueue({ id: String(id), url, mimeType, limitBytes })
    invalidateCacheIndex()
    return result?.state === 'cached'
  } catch {
    return false
  }
}

export async function trimCache(limitMb: number): Promise<number> {
  if (!available()) return 0
  try {
    const result = await nativeCache.trim({ limitBytes: cacheLimitBytes(limitMb) })
    invalidateCacheIndex()
    return Number(result?.total) || 0
  } catch {
    return 0
  }
}

export async function cacheStats(): Promise<{ total: number; count: number }> {
  if (!available()) return { total: 0, count: 0 }
  try {
    const result = await nativeCache.list()
    const files = result.files || []
    return { total: files.reduce((sum, file) => sum + (Number(file.size) || 0), 0), count: files.length }
  } catch {
    return { total: 0, count: 0 }
  }
}

export async function clearCache(): Promise<void> {
  if (!available()) return
  try {
    await nativeCache.clear()
    invalidateCacheIndex()
  } catch {
    // 清除失败保留原状，下次再清
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
  return `${Math.round(bytes / 1024 / 1024)} MB`
}
