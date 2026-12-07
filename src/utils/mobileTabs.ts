export const MOBILE_TABS = [
  { id: 'recommend', label: '订阅', path: '/recommend' },
  { id: 'search', label: '搜索', path: '/search' },
  { id: 'recent', label: '最近', path: '/recent' },
  { id: 'downloads', label: '本地', path: '/downloads' },
  { id: 'mine', label: '我的', path: '/mine' },
] as const

export type MobileTabId = typeof MOBILE_TABS[number]['id']
export const DEFAULT_MOBILE_TABS: MobileTabId[] = MOBILE_TABS.map(tab => tab.id)

export function normalizeMobileTabs(value: unknown): MobileTabId[] {
  if (!Array.isArray(value)) return [...DEFAULT_MOBILE_TABS]
  // 「我的」是设置、收藏、歌单等入口的归属页，始终保留
  return MOBILE_TABS.filter(tab => tab.id === 'mine' || value.includes(tab.id)).map(tab => tab.id)
}
