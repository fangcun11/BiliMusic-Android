import { useEffect, useState } from 'react'
import { Download, FolderOpen } from 'lucide-react'
import { Btn, Page, PageHeader } from '@/components/bili/ui'
import { usePlayer } from '@/contexts/PlayerContext'
import { useAppSettings } from '@/hooks/useAppSettings'
import { isMobilePlatform } from '@/hooks/useIsMobile'
import { cacheAvailable, cacheStats, clearCache, formatBytes, trimCache } from '@/services/autoCache'
import type { AppSettings } from '@/types'
import { SettingsCard } from './blocks'

/** 下载与缓存：下载目录、下载音质、自动缓存与上限、缓存用量清理 */
export default function DownloadSection() {
  const { showToast } = usePlayer()
  const { settings, setAppSettings } = useAppSettings()

  const [cacheUsage, setCacheUsage] = useState({ total: 0, count: 0 })
  const [cacheBusy, setCacheBusy] = useState(false)

  // ===== 自动缓存占用 =====
  useEffect(() => {
    if (!cacheAvailable()) return
    let cancelled = false
    void cacheStats().then((stat) => { if (!cancelled) setCacheUsage(stat) })
    return () => { cancelled = true }
  }, [settings.autoCache, settings.cacheLimitMb])

  const changeCacheLimit = async (limitMb: number) => {
    setAppSettings({ cacheLimitMb: limitMb })
    if (!cacheAvailable()) return
    await trimCache(limitMb)
    setCacheUsage(await cacheStats())
  }

  const clearAutoCache = async () => {
    setCacheBusy(true)
    await clearCache()
    setCacheUsage(await cacheStats())
    setCacheBusy(false)
  }

  const changeDownloadDir = async () => {
    try {
      const picker = window.electronAPI?.downloads?.chooseDirectory
      const next = picker
        ? (await picker({ directory: settings.downloadDir })).directory
        : window.prompt('请输入下载目录', settings.downloadDir)
      if (next?.trim()) setAppSettings({ downloadDir: next.trim() })
    } catch (error) {
      showToast(error instanceof Error ? error.message : '无法选择下载目录')
    }
  }

  return (
    <Page>
      <PageHeader title="下载与缓存" backTo="/settings" />
      <SettingsCard title={<><Download size={14} />下载</>}>
        {!isMobilePlatform() ? (
          <div className="bl-cell">
            <span className="bl-cell__lb">下载目录</span>
            <span className="bl-cell__val" title={settings.downloadDir}>{settings.downloadDir || '系统音乐目录 / BiliMusic'}</span>
            <Btn small onClick={changeDownloadDir}>
              <FolderOpen size={13} />更改
            </Btn>
          </div>
        ) : (
          <div className="bl-cell">
            <span className="bl-cell__lb">
              保存位置
              <small>自动保存到系统音乐目录</small>
            </span>
            <span className="bl-cell__val">Music/BiliMusic/</span>
          </div>
        )}
        <div className="bl-cell">
          <span className="bl-cell__lb">
            下载音质
            <small>以音源实际提供的音质为准</small>
          </span>
          <select
            className="bl-sel"
            value={settings.downloadQuality}
            aria-label="下载音质"
            onChange={(event) => setAppSettings({ downloadQuality: event.target.value as AppSettings['downloadQuality'] })}
          >
            {['标准', '高品质', '无损'].map(option => <option key={option}>{option}</option>)}
          </select>
        </div>
        {cacheAvailable() && (
          <>
            <div className="bl-cell">
              <span className="bl-cell__lb">
                自动缓存
                <small>边听边存到 App 私有缓存，超上限删最久未播放的</small>
              </span>
              <button
                type="button"
                className={`bl-sw ${settings.autoCache ? 'is-on' : ''}`}
                role="switch"
                aria-checked={settings.autoCache}
                aria-label="自动缓存"
                onClick={() => setAppSettings({ autoCache: !settings.autoCache })}
              />
            </div>
            {settings.autoCache && (
              <>
                <div className="bl-cell">
                  <span className="bl-cell__lb">缓存上限</span>
                  <select
                    className="bl-sel"
                    value={settings.cacheLimitMb}
                    aria-label="缓存上限"
                    onChange={(event) => { void changeCacheLimit(Number(event.target.value)) }}
                  >
                    <option value={300}>300 MB</option>
                    <option value={1024}>1 GB</option>
                    <option value={2048}>2 GB</option>
                  </select>
                </div>
                <div className="bl-cell">
                  <span className="bl-cell__lb">
                    已用缓存
                    <small>共 {cacheUsage.count} 首</small>
                  </span>
                  <span className="bl-cell__val">{formatBytes(cacheUsage.total)}</span>
                  <Btn small danger disabled={cacheBusy} onClick={() => { void clearAutoCache() }}>
                    清除
                  </Btn>
                </div>
              </>
            )}
          </>
        )}
      </SettingsCard>
    </Page>
  )
}
