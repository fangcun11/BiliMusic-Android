import { Capacitor, registerPlugin } from '@capacitor/core'
import type { Track } from '@/types'
import type { DownloadJob, DownloadPart, DownloadRecord, DownloadsApi } from '@/types/downloads'
import type { PartAudioSource, TrackSource } from '@/services/bilibiliApi'
import { loadAppSettings } from '@/utils/storage'

const nativeDownloads = registerPlugin<DownloadsApi>('Downloads')
const KEY = 'bilimusic_downloads'
let records: DownloadRecord[] | undefined
const listeners = new Set<() => void>()
const nativeJobs = new Map<string, DownloadJob>()
const generations = new Map<string, number>()
let refreshing: Promise<void> | undefined
let processing = false
let lastRefresh = 0
let nativeRevision = 0
const cancelling = new Map<string, Promise<void>>()

function api(): DownloadsApi | undefined {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') return nativeDownloads
  return window.electronAPI?.downloads
}
export const canDownload = () => Boolean(api())
export function getDownloads(): DownloadRecord[] {
  if (!records) {
    try {
      const stored = JSON.parse(localStorage.getItem(KEY) || '[]')
      records = Array.isArray(stored) ? stored.filter(item => typeof item?.id === 'string' && item.track && Array.isArray(item.parts)) : []
      records = records!.map(record => record.state === 'preparing'
        ? { ...record, state: 'failed', error: '音源解析未完成，请重试' } : record)
    } catch { records = [] }
  }
  return records!
}
export function subscribeDownloads(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener) } }
function save(next: DownloadRecord[]) {
  records = next
  try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* In-memory tasks can continue if storage is full. */ }
  listeners.forEach(listener => listener())
}
function update(id: string, edit: (record: DownloadRecord) => DownloadRecord) {
  save(getDownloads().map(record => record.id === id ? edit(record) : record))
}
function summarize(record: DownloadRecord): DownloadRecord {
  if (record.state === 'preparing' || record.state === 'cancelled' || !record.parts.length) return record
  const parts = record.parts
  const state = parts.every(part => part.state === 'completed') ? 'completed'
    : parts.some(part => part.state === 'failed') ? 'failed'
    : parts.some(part => part.state === 'downloading') ? 'downloading'
    : parts.some(part => part.state === 'paused') ? 'paused' : 'queued'
  return { ...record, state, error: parts.find(part => part.state === 'failed')?.error }
}
export async function refreshDownloads() {
  if (!api()) return
  if (refreshing) return refreshing
  refreshing = (async () => {
    const revision = nativeRevision
    const result = await api()!.list()
    if (revision !== nativeRevision) return
    nativeJobs.clear()
    result.jobs.forEach(job => nativeJobs.set(job.id, job))
    let changed = false
    const next = getDownloads().map(record => {
      const parts = record.parts.map(part => {
        const job = nativeJobs.get(part.id)
        if (!job) {
          if (part.state === 'completed' || part.state === 'downloading' || part.state === 'paused') {
            changed = true
            return { ...part, state: 'failed' as const, localUrl: undefined, error: '本地文件或任务已被移除，请重试' }
          }
          return part
        }
        if (part.state === job.state && part.received === job.received && part.total === job.total && part.localUrl === job.localUrl && part.error === job.error) return part
        changed = true
        return { ...part, ...job }
      })
      return parts.some((part, i) => part !== record.parts[i]) ? summarize({ ...record, parts }) : record
    })
    if (changed) save(next)
    lastRefresh = Date.now()
  })().finally(() => { refreshing = undefined })
  return refreshing
}

function selectAudio(streams: any[] | null | undefined, quality: DownloadRecord['quality']) {
  if (!streams?.length) throw Error('该视频没有可下载的音频')
  const sorted = [...streams].sort((a, b) => a.bandwidth - b.bandwidth)
  if (quality === '标准') return sorted[0]
  const normal = sorted.filter(stream => ![30250, 30251].includes(stream.id))
  return quality === '高品质' && normal.length ? normal[normal.length - 1] : sorted[sorted.length - 1]
}
function extension(mime: string) {
  if (mime.includes('wav')) return 'wav'
  if (mime.includes('flac')) return 'flac'
  if (mime.includes('mpeg')) return 'mp3'
  if (mime.includes('ogg')) return 'ogg'
  if (mime.includes('webm')) return 'webm'
  return 'm4a'
}
async function processQueue() {
  if (processing || !api()) return
  processing = true
  try {
    while (true) {
      const record = getDownloads().find(item => ['queued', 'downloading', 'paused'].includes(item.state)
        && item.parts.some(part => part.state === 'queued' && !nativeJobs.has(part.id)))
      if (!record) break
      const part = record.parts.find(item => item.state === 'queued' && !nativeJobs.has(item.id))!
      const generation = generations.get(record.id) || 0
      const valid = () => (generations.get(record.id) || 0) === generation
        && !['cancelled', 'failed'].includes(getDownloads().find(item => item.id === record.id)?.state || 'cancelled')
      try {
        const { getPlayUrl, collectAudioStreams } = await import('@/services/bilibiliApi')
        const data = await getPlayUrl(record.track.bvid || record.id, part.cid, record.track.aid)
        if (!valid()) continue
        // 常规音轨为空的视频，杜比 / 无损音轨仍可能下载得到。
        const audio = selectAudio(collectAudioStreams(data), record.quality)
        const mimeType = audio.mimeType || 'audio/mp4'
        const partDuration = (data.timelength || 0) / 1000 || data.dash?.duration || part.duration
        const job = await api()!.enqueue({
          id: part.id, url: audio.baseUrl || audio.base_url,
          filename: `${record.track.title}${record.parts.length > 1 ? ` - ${part.title}` : ''}.${extension(mimeType)}`,
          title: record.parts.length > 1 ? `${record.track.title} · ${part.title}` : record.track.title,
          mimeType, directory: record.directory,
        })
        nativeRevision++
        if (!valid()) { await api()!.remove({ id: part.id }); continue }
        nativeJobs.set(part.id, job)
        update(record.id, item => summarize({ ...item, parts: item.parts.map(current => current.id === part.id
          ? { ...current, ...job, mimeType, duration: partDuration } : current) }))
      } catch (error) {
        if ((generations.get(record.id) || 0) !== generation) continue
        update(record.id, item => summarize({ ...item, parts: item.parts.map(current => current.id === part.id
          ? { ...current, state: 'failed', error: error instanceof Error ? error.message : '音源解析失败，请重试' } : current) }))
      }
    }
  } finally { processing = false }
}

export async function startDownload(track: Track) {
  if (!api()) throw Error('请在 Android 或 Windows 客户端中下载')
  if (!track.bvid && !(track.aid && track.cid)) throw Error('这首歌缺少视频信息，无法下载')
  await cancelling.get(track.id)
  await refreshDownloads()
  const previous = getDownloads().find(item => item.id === track.id)
  if (previous && ['preparing', 'queued', 'downloading', 'paused', 'completed'].includes(previous.state)) return false
  const generation = (generations.get(track.id) || 0) + 1
  generations.set(track.id, generation)
  const settings = loadAppSettings()
  const record: DownloadRecord = { id: track.id, track: { ...track }, state: 'preparing', parts: previous?.parts || [],
    quality: settings.downloadQuality, directory: Capacitor.getPlatform() === 'android' ? '' : settings.downloadDir,
    createdAt: previous?.createdAt || new Date().toISOString() }
  save([record, ...getDownloads().filter(item => item.id !== track.id)])
  try {
    const { getVideoDetail } = await import('@/services/bilibiliApi')
    const detail = await getVideoDetail(track.bvid).catch(error => {
      if (track.aid && track.cid) return { aid: Number(track.aid), cid: Number(track.cid), duration: track.duration, title: track.title, pages: undefined }
      throw error
    })
    if (generations.get(track.id) !== generation) return false
    const allPages = detail.pages || []
    const pages = allPages.length > 1 && allPages.every(page => page.duration > 0 && page.cid > 0)
      ? allPages : [{ cid: detail.cid, duration: detail.duration || track.duration, page: 1, part: detail.title }]
    if (!pages.length || pages.some(page => !page.cid)) throw Error('无法取得下载分 P 信息')
    const parts: DownloadPart[] = pages.map((page, index) => {
      const id = `${(track.bvid || track.id).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100)}_${page.cid}`
      const old = previous?.parts.find(part => part.id === id)
      const job = nativeJobs.get(id)
      if (job?.state === 'failed') nativeJobs.delete(id)
      return { id, cid: page.cid, title: page.part || `P${index + 1}`, duration: page.duration,
        state: 'queued', received: 0, total: 0,
        ...(job && job.state !== 'failed' ? { mimeType: old?.mimeType, ...job } : {}) }
    })
    update(track.id, item => summarize({ ...item, track: { ...item.track, aid: detail.aid, cid: detail.cid }, state: 'queued', parts }))
    void processQueue()
    return true
  } catch (error) {
    if (generations.get(track.id) === generation) update(track.id, item => ({ ...item, state: 'failed', error: error instanceof Error ? error.message : '音源解析失败' }))
    throw error
  }
}

export async function cancelDownload(id: string, deleteFiles = false) {
  if (cancelling.has(id)) return cancelling.get(id)
  const record = getDownloads().find(item => item.id === id)
  if (!record || !api()) return
  const operation = (async () => {
    generations.set(id, (generations.get(id) || 0) + 1)
    nativeRevision++
    update(id, item => ({ ...item, state: 'cancelled', error: undefined }))
    for (const part of record.parts) {
      if (!deleteFiles && part.state === 'completed') continue
      await api()!.remove({ id: part.id })
      nativeRevision++
      nativeJobs.delete(part.id)
    }
    if (deleteFiles) save(getDownloads().filter(item => item.id !== id))
    else update(id, item => ({ ...item, parts: item.parts.map(part => part.state === 'completed' ? part : { ...part, state: 'failed', error: '下载已取消' }) }))
  })()
  cancelling.set(id, operation)
  try { await operation } finally { cancelling.delete(id) }
}
export async function openDownloadDirectory() {
  await api()?.openDirectory?.({ directory: loadAppSettings().downloadDir })
}

export function mountDownloadManager() {
  if (!api()) return () => {}
  const tick = () => {
    if (document.visibilityState === 'hidden') return
    const busy = getDownloads().some(record => ['queued', 'downloading', 'paused'].includes(record.state))
    if (!busy && Date.now() - lastRefresh < 15000) return
    void refreshDownloads().then(processQueue).catch(() => {})
  }
  const timer = window.setInterval(tick, 1000)
  document.addEventListener('visibilitychange', tick)
  window.addEventListener('online', tick)
  tick()
  return () => {
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', tick)
    window.removeEventListener('online', tick)
  }
}

/** Build an offline source without putting device-specific paths into songs or WebDAV data. */
export async function getDownloadedSource(id: string): Promise<TrackSource | null> {
  if (!api()) return null
  await refreshDownloads()
  const record = getDownloads().find(item => item.id === id && item.state === 'completed')
  if (!record || !record.parts.length || record.parts.some(part => !part.localUrl)) return null
  const localParts: Record<number, PartAudioSource> = {}
  record.parts.forEach(part => { localParts[part.cid] = { audioUrl: part.localUrl!, duration: part.duration, audioQuality: 0, audioMimeType: part.mimeType || 'audio/mp4' } })
  const first = record.parts[0]
  return { bvid: record.track.bvid, aid: Number(record.track.aid) || 0, cid: first.cid,
    title: record.track.title, artist: record.track.artist, coverUrl: record.track.coverUrl,
    ...localParts[first.cid], duration: record.parts.reduce((sum, part) => sum + part.duration, 0), localParts,
    parts: record.parts.length > 1 ? record.parts.map((part, index) => ({ cid: part.cid, duration: part.duration, page: index + 1, part: part.title, dimension: { width: 0, height: 0, rotate: 0 } })) : undefined }
}
