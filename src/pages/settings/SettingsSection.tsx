import type { ComponentType } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import PlaySection from './PlaySection'
import FxSection from './FxSection'
import DownloadSection from './DownloadSection'
import LookSection from './LookSection'
import TransferSection from './TransferSection'
import SyncSection from './SyncSection'
import AboutSection from './AboutSection'

/** 与 App.tsx 路由约定的 7 个设置分组，顺序即首页展示顺序 */
export const SETTING_SECTIONS = ['play', 'fx', 'download', 'look', 'transfer', 'sync', 'about'] as const
export type SettingSection = typeof SETTING_SECTIONS[number]

const SECTION_PAGES: Record<SettingSection, ComponentType> = {
  play: PlaySection,
  fx: FxSection,
  download: DownloadSection,
  look: LookSection,
  transfer: TransferSection,
  sync: SyncSection,
  about: AboutSection,
}

/** 设置子页调度：每个 section 一个组件，未识别的 section 回设置首页 */
export default function SettingsSection() {
  const { section } = useParams<{ section: string }>()
  if (!section || !SETTING_SECTIONS.includes(section as SettingSection)) {
    return <Navigate to="/settings" replace />
  }
  const SectionPage = SECTION_PAGES[section as SettingSection]
  return <SectionPage />
}
