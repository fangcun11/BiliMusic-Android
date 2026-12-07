import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronRight,
  Cloud,
  Download,
  FileDown,
  Info,
  Music2,
  Palette,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react'
import { Page, PageHeader } from '@/components/bili/ui'
import { useTheme } from '@/hooks/useTheme'
import { useAppSettings } from '@/hooks/useAppSettings'
import { webdavGetConfig } from '@/utils/webdavWeb'
import { loadPlaylists } from '@/utils/storage'
import type { SettingSection } from './settings/SettingsSection'
import type { ThemeMode } from '@/types'

const THEME_LABEL: Record<ThemeMode, string> = { light: '浅色', dark: '深色', system: '系统' }

function formatCacheLimit(mb: number) {
  return mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`
}

/** 设置首页：分组入口列表，具体设置项收进各自子页 */
export default function Settings() {
  const navigate = useNavigate()
  const { mode } = useTheme()
  const { settings } = useAppSettings()

  const [appVersion, setAppVersion] = useState('1.0.9')
  const [davConfigured, setDavConfigured] = useState(false)

  useEffect(() => {
    window.electronAPI?.getAppVersion?.()?.then((v) => {
      if (v) setAppVersion(v)
    })
  }, [])

  useEffect(() => {
    const api = window.electronAPI
    if (api?.getWebdavConfig) {
      api.getWebdavConfig().then((c) => setDavConfigured(Boolean(c?.configured)))
    } else {
      setDavConfigured(webdavGetConfig().configured)
    }
  }, [])

  const entries: { id: SettingSection; icon: LucideIcon; label: string; summary: string }[] = [
    {
      id: 'play',
      icon: Music2,
      label: '播放与音质',
      summary: settings.playQuality,
    },
    {
      id: 'fx',
      icon: SlidersHorizontal,
      label: '音效与均衡器',
      summary: settings.fxEnabled ? '开' : '关闭',
    },
    {
      id: 'download',
      icon: Download,
      label: '下载与缓存',
      summary: settings.autoCache ? `缓存上限 ${formatCacheLimit(settings.cacheLimitMb)}` : '自动缓存关',
    },
    {
      id: 'look',
      icon: Palette,
      label: '外观与底栏',
      summary: THEME_LABEL[mode],
    },
    {
      id: 'transfer',
      icon: FileDown,
      label: '歌单迁移',
      summary: `${loadPlaylists().length} 个本地歌单`,
    },
    {
      id: 'sync',
      icon: Cloud,
      label: '歌单云同步',
      summary: davConfigured ? '已配置' : '未配置 WebDAV',
    },
    {
      id: 'about',
      icon: Info,
      label: '更新与关于',
      summary: `v${appVersion}`,
    },
  ]

  return (
    <Page>
      <PageHeader title="设置" backTo="/mine" />
      <div className="bl-set-list">
        {entries.map(({ id, icon: Icon, label, summary }) => (
          <button
            key={id}
            type="button"
            className="bl-set-entry"
            onClick={() => navigate(`/settings/${id}`)}
          >
            <span className="bl-set-entry__ic"><Icon size={18} /></span>
            <span className="bl-set-entry__main">
              <span className="bl-set-entry__lb">{label}</span>
              <span className="bl-set-entry__sub">{summary}</span>
            </span>
            <ChevronRight size={18} className="bl-set-entry__chev" />
          </button>
        ))}
      </div>
      <p className="bl-note">音源来自 B站视频 · 设置保存在本机</p>
    </Page>
  )
}
