import { useEffect, useSyncExternalStore } from 'react'
import { getDownloads, subscribeDownloads, mountDownloadManager } from '@/services/downloads'

export function useDownloads() { return useSyncExternalStore(subscribeDownloads, getDownloads) }
export function useDownloadRecord(id: string) {
  return useSyncExternalStore(subscribeDownloads, () => getDownloads().find(record => record.id === id))
}
export function useDownloadManager() { useEffect(mountDownloadManager, []) }
