import type { Track, AppSettings } from './index'

export type DownloadState = 'queued' | 'downloading' | 'paused' | 'completed' | 'failed'
export interface DownloadJob {
  id: string
  state: DownloadState
  received: number
  total: number
  localUrl?: string
  error?: string
}
export interface DownloadRequest {
  id: string
  url: string
  filename: string
  title: string
  mimeType: string
  directory?: string
}
export interface DownloadsApi {
  list: () => Promise<{ jobs: DownloadJob[]; directory: string }>
  enqueue: (input: DownloadRequest) => Promise<DownloadJob>
  remove: (input: { id: string }) => Promise<void>
  openDirectory?: (input: { directory?: string }) => Promise<void>
  chooseDirectory?: (input: { directory?: string }) => Promise<{ directory: string | null }>
}
export interface DownloadPart extends DownloadJob {
  mimeType?: string
  cid: number
  title: string
  duration: number
}
export interface DownloadRecord {
  id: string
  track: Track
  parts: DownloadPart[]
  quality: AppSettings['downloadQuality']
  directory: string
  createdAt: string
  state: DownloadState | 'preparing' | 'cancelled'
  error?: string
}
