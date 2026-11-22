import { app, ipcMain, shell, net, dialog } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { DownloadJob, DownloadRequest } from '../src/types/downloads'

interface StoredJob extends DownloadJob {
  url: string
  filePath: string
  mimeType: string
}

const validId = /^[a-zA-Z0-9_-]{1,160}$/
const jobs = new Map<string, StoredJob>()
const active = new Map<string, AbortController>()
let initialized = false
let saveTimer: ReturnType<typeof setTimeout> | undefined
const indexPath = () => path.join(app.getPath('userData'), 'download-index.json')
const defaultDirectory = () => path.join(app.getPath('music'), 'BiliMusic')

function save() {
  clearTimeout(saveTimer)
  saveTimer = undefined
  const target = indexPath()
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(`${target}.tmp`, JSON.stringify([...jobs.values()]))
  fs.renameSync(`${target}.tmp`, target)
}
function scheduleSave() {
  if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = undefined; save() }, 500)
}
function init() {
  if (initialized) return
  initialized = true
  try {
    const stored = JSON.parse(fs.readFileSync(indexPath(), 'utf8'))
    if (Array.isArray(stored)) for (const item of stored) {
      if (!validId.test(item.id) || typeof item.filePath !== 'string') continue
      if (item.state !== 'completed') {
        item.state = 'failed'
        item.error = '上次下载未完成，请重试'
      }
      jobs.set(item.id, item)
    }
  } catch { /* First launch has no download index. */ }
}
function publicJob(job: StoredJob): DownloadJob {
  if (job.state === 'completed' && !fs.existsSync(job.filePath)) {
    job.state = 'failed'
    job.error = '本地文件已被移除，请重新下载'
    scheduleSave()
  }
  return { id: job.id, state: job.state, received: job.received, total: job.total,
    error: job.error, localUrl: job.state === 'completed' ? `app://local/__downloads/${job.id}` : undefined }
}
function pump() {
  for (const job of jobs.values()) {
    if (active.size >= 2) break
    if (job.state !== 'queued' || active.has(job.id)) continue
    const controller = new AbortController()
    active.set(job.id, controller)
    job.state = 'downloading'
    void transfer(job, controller)
  }
}
async function transfer(job: StoredJob, controller: AbortController) {
  const partial = `${job.filePath}.part`
  try {
    const url = new URL(job.url)
    const headers: Record<string, string> = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36', 'Accept-Encoding': 'identity',
    }
    if (url.protocol === 'https:' && /\.(bilivideo\.com|bilivideo\.cn|hdslb\.com|akamaized\.net|biliapi\.net)$/.test(url.hostname)) {
      headers.Referer = 'https://www.bilibili.com/'
    }
    const response = await net.fetch(job.url, { signal: controller.signal, headers })
    if (!response.ok || !response.body) throw Error(`下载失败（HTTP ${response.status}），请重试`)
    job.total = Number(response.headers.get('content-length')) || 0
    job.received = 0
    const meter = new Transform({ transform(chunk, _encoding, callback) {
      job.received += chunk.length
      scheduleSave()
      callback(null, chunk)
    } })
    await pipeline(Readable.fromWeb(response.body as any), meter, fs.createWriteStream(partial), { signal: controller.signal })
    if (jobs.get(job.id) !== job || controller.signal.aborted) return
    if (!job.received) throw Error('音频文件为空，请重试')
    await fs.promises.rename(partial, job.filePath)
    job.state = 'completed'
    job.total = job.received
    delete job.error
    // Persist completion before exposing it to the renderer or allowing a restart.
    save()
  } catch (error) {
    if (jobs.get(job.id) === job) {
      job.state = 'failed'
      job.error = error instanceof Error ? error.message : '下载失败，请重试'
    }
  } finally {
    await fs.promises.rm(partial, { force: true }).catch(() => {})
    if (active.get(job.id) === controller) active.delete(job.id)
    save()
    pump()
  }
}

export function registerDownloadHandlers() {
  init()
  ipcMain.handle('downloads:list', () => ({ jobs: [...jobs.values()].map(publicJob), directory: defaultDirectory() }))
  ipcMain.handle('downloads:enqueue', async (_event, input: DownloadRequest) => {
    if (!validId.test(input.id) || !/^https?:\/\//i.test(input.url) || input.url.length > 20000) throw Error('下载参数无效')
    const existing = jobs.get(input.id)
    if (existing && publicJob(existing).state === 'completed') return publicJob(existing)
    if (existing && active.has(input.id)) return publicJob(existing)
    const directory = input.directory?.trim() || defaultDirectory()
    if (!path.isAbsolute(directory)) throw Error('请选择有效的绝对下载目录')
    await fs.promises.mkdir(directory, { recursive: true })
    const filename = path.basename(input.filename).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 160)
    if (!filename || filename === '.' || filename === '..') throw Error('文件名无效')
    const job: StoredJob = { id: input.id, state: 'queued', received: 0, total: 0, url: input.url,
      filePath: path.join(directory, `${input.id}-${filename}`), mimeType: input.mimeType || 'audio/mp4' }
    jobs.set(job.id, job)
    save()
    pump()
    return publicJob(job)
  })
  ipcMain.handle('downloads:remove', async (_event, input: { id: string }) => {
    const job = jobs.get(input.id)
    if (!job) return
    active.get(job.id)?.abort()
    // Wait until an active stream releases its file before removing it on Windows.
    while (active.has(job.id)) await new Promise(resolve => setTimeout(resolve, 25))
    await fs.promises.rm(job.filePath, { force: true })
    await fs.promises.rm(`${job.filePath}.part`, { force: true })
    jobs.delete(job.id)
    save()
  })
  ipcMain.handle('downloads:open-directory', async (_event, input: { directory?: string } = {}) => {
    const directory = input.directory?.trim() || defaultDirectory()
    if (!path.isAbsolute(directory)) throw Error('下载目录无效')
    await fs.promises.mkdir(directory, { recursive: true })
    const error = await shell.openPath(directory)
    if (error) throw Error(error)
  })
  ipcMain.handle('downloads:choose-directory', async (_event, input: { directory?: string } = {}) => {
    const result = await dialog.showOpenDialog({ title: '选择音乐下载目录', defaultPath: input.directory || defaultDirectory(), properties: ['openDirectory', 'createDirectory'] })
    return { directory: result.canceled ? null : result.filePaths[0] || null }
  })
}

/** Only indexed, completed audio files are addressable; arbitrary filesystem paths are never accepted. */
export function localDownloadResponse(request: Request): Response {
  init()
  const id = decodeURIComponent(new URL(request.url).pathname.slice('/__downloads/'.length))
  const job = validId.test(id) ? jobs.get(id) : undefined
  if (!job || publicJob(job).state !== 'completed') return new Response('File unavailable', { status: 404 })
  const size = fs.statSync(job.filePath).size
  let start = 0, end = size - 1
  const range = request.headers.get('range')
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (!match || (!match[1] && !match[2])) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    if (!match[1]) start = Math.max(0, size - Number(match[2]))
    else { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])) }
    if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
  }
  const headers: Record<string, string> = { 'Content-Type': job.mimeType, 'Accept-Ranges': 'bytes', 'Content-Length': String(end - start + 1) }
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  const body = request.method === 'HEAD' ? null : Readable.toWeb(fs.createReadStream(job.filePath, { start, end }))
  return new Response(body as BodyInit, { status: range ? 206 : 200, headers })
}
