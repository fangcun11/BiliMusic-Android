export const MOBILE_TABS = [
  { id: 'recommend', label: '现在就听', path: '/recommend' },
  { id: 'recent', label: '最近', path: '/recent' },
  { id: 'downloads', label: '资料库', path: '/downloads' },
  { id: 'search', label: '搜索', path: '/search' },
  { id: 'mine', label: '我的', path: '/mine' },
] as const

export type MobileTabId = typeof MOBILE_TABS[number]['id']
export const DEFAULT_MOBILE_TABS: MobileTabId[] = MOBILE_TABS.map(tab => tab.id)

/** 底栏下限：只剩「我的」一项时导航失去意义，至少 3 项（含必选的「我的」） */
export const MIN_MOBILE_TABS = 3

export function normalizeMobileTabs(value: unknown): MobileTabId[] {
  // 「我的」是设置、收藏、歌单等入口的归属页，始终保留
  const picked = Array.isArray(value)
    ? MOBILE_TABS.filter(tab => tab.id === 'mine' || value.includes(tab.id)).map(tab => tab.id)
    : [...DEFAULT_MOBILE_TABS]
  if (picked.length >= MIN_MOBILE_TABS) return picked
  // 不足 3 项时按默认顺序补齐
  const filled = [...picked]
  for (const tab of DEFAULT_MOBILE_TABS) {
    if (filled.length >= MIN_MOBILE_TABS) break
    if (!filled.includes(tab)) filled.push(tab)
  }
  return MOBILE_TABS.filter(tab => filled.includes(tab.id)).map(tab => tab.id)
}

/** 勾选/取消一项；取消后会不足 3 项时保持原样（由设置页给出提示） */
export function toggleMobileTab(current: unknown, id: MobileTabId): MobileTabId[] {
  const list = normalizeMobileTabs(current)
  if (list.includes(id)) {
    if (list.length <= MIN_MOBILE_TABS) return list
    return list.filter(item => item !== id)
  }
  return MOBILE_TABS.filter(tab => tab.id === id || list.includes(tab.id)).map(tab => tab.id)
}
