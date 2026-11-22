export const MOBILE_TABS = [
  { id: 'recommend', label: '推荐', path: '/recommend' },
  { id: 'search', label: '搜索', path: '/search' },
  { id: 'recent', label: '最近', path: '/recent' },
  { id: 'favorites', label: '喜欢', path: '/favorites' },
  { id: 'playlists', label: '歌单', path: '/playlists' },
  { id: 'downloads', label: '本地', path: '/downloads' },
  { id: 'settings', label: '设置', path: '/settings' },
] as const

export type MobileTabId = typeof MOBILE_TABS[number]['id']
export const DEFAULT_MOBILE_TABS: MobileTabId[] = MOBILE_TABS.map(tab => tab.id)

export function normalizeMobileTabs(value: unknown): MobileTabId[] {
  if (!Array.isArray(value)) return [...DEFAULT_MOBILE_TABS]
  return MOBILE_TABS.filter(tab => tab.id === 'settings' || value.includes(tab.id)).map(tab => tab.id)
}
