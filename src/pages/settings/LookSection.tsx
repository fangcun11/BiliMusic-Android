import { useState, type ReactNode } from 'react'
import { Monitor, Moon, Palette, PanelBottom, Sun } from 'lucide-react'
import { Page, PageHeader } from '@/components/bili/ui'
import { useTheme } from '@/hooks/useTheme'
import { useAppSettings } from '@/hooks/useAppSettings'
import {
  MOBILE_TABS,
  MIN_MOBILE_TABS,
  normalizeMobileTabs,
  toggleMobileTab,
  type MobileTabId,
} from '@/utils/mobileTabs'
import type { ThemeMode } from '@/types'
import { SettingsCard } from './blocks'

const THEME_OPTIONS: [ThemeMode, string, ReactNode][] = [
  ['light', '浅色', <Sun key="s" size={13} />],
  ['dark', '深色', <Moon key="m" size={13} />],
  ['system', '系统', <Monitor key="y" size={13} />],
]

/** 外观与底栏：主题模式、底栏显示项（至少保留 3 项，「我的」必选） */
export default function LookSection() {
  const { mode, setMode } = useTheme()
  const { settings, setAppSettings } = useAppSettings()
  const [tabHint, setTabHint] = useState('')

  const selectedTabs = normalizeMobileTabs(settings.mobileTabs)
  const atLowerLimit = selectedTabs.length <= MIN_MOBILE_TABS

  const onToggleTab = (id: MobileTabId) => {
    const next = toggleMobileTab(settings.mobileTabs, id)
    // 低于下限时 toggleMobileTab 保持原样未移除项，这里给出可见提示
    if (selectedTabs.includes(id) && next.length === selectedTabs.length) {
      setTabHint(`至少保留 ${MIN_MOBILE_TABS} 项`)
      return
    }
    setTabHint('')
    setAppSettings({ mobileTabs: next })
  }

  return (
    <Page>
      <PageHeader title="外观与底栏" backTo="/settings" />
      <SettingsCard title={<><Palette size={14} />外观</>}>
        <div className="bl-cell">
          <span className="bl-cell__lb">
            主题模式
            <small>深色主题下自动使用深色底与低亮度卡片</small>
          </span>
          <div className="bl-seg">
            {THEME_OPTIONS.map(([value, label, icon]) => (
              <button key={value} type="button" className={mode === value ? 'is-on' : ''} onClick={() => setMode(value)}>
                {icon}{label}
              </button>
            ))}
          </div>
        </div>
      </SettingsCard>

      <SettingsCard title={<><PanelBottom size={14} />底部栏</>}>
        <p className="bl-hint">
          选择显示的功能（{selectedTabs.length}/{MOBILE_TABS.length}），「我的」始终保留，至少保留 {MIN_MOBILE_TABS} 项。
        </p>
        {MOBILE_TABS.map(tab => {
          const checked = selectedTabs.includes(tab.id)
          const locked = tab.id === 'mine' || (checked && atLowerLimit)
          return (
            <div key={tab.id} className="bl-cell">
              <span className="bl-cell__lb">
                {tab.label}
                {tab.id === 'mine' && <small>必选</small>}
              </span>
              <button
                type="button"
                className={`bl-sw ${checked ? 'is-on' : ''}`}
                role="switch"
                aria-checked={checked}
                aria-label={`显示${tab.label}`}
                disabled={locked}
                onClick={() => onToggleTab(tab.id)}
              />
            </div>
          )
        })}
        {tabHint && <p className="bl-hint bl-set-tabhint" role="status">{tabHint}</p>}
      </SettingsCard>
    </Page>
  )
}
