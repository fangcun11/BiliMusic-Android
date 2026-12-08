import { NavLink, useLocation } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  CirclePlay,
  Clock,
  Library,
  Search,
  UserRound,
  type LucideIcon,
} from 'lucide-react'
import { useAppSettings } from '@/hooks/useAppSettings'
import { MOBILE_TABS, normalizeMobileTabs, type MobileTabId } from '@/utils/mobileTabs'

const icons: Record<MobileTabId, LucideIcon> = {
  recommend: CirclePlay,
  recent: Clock,
  downloads: Library,
  search: Search,
  mine: UserRound,
}

/** 底栏用短标签，56px 的胶囊位放得下 */
const SHORT_LABEL: Record<MobileTabId, string> = {
  recommend: '推荐',
  recent: '最近',
  downloads: '资料库',
  search: '搜索',
  mine: '我的',
}

/** 「我的」归属的子页前缀：设置（含 /settings/:section）、我喜欢、歌单、订阅、收藏夹（含 /favs/:folderId） */
const MINE_PREFIXES = ['/mine', '/settings', '/favorites', '/playlists', '/subs', '/favs']

export default function TabBar() {
  const { settings } = useAppSettings()
  const location = useLocation()
  // normalizeMobileTabs 保证至少 3 项且必含「我的」
  const selected = normalizeMobileTabs(settings.mobileTabs)
  const tabs = MOBILE_TABS.filter(tab => selected.includes(tab.id))
  // 搜索提成胶囊右侧的独立圆钮（MeiloX / iOS 26 的底栏结构），其余 tab 进胶囊
  const searchTab = tabs.find(tab => tab.id === 'search')
  const dockTabs = tabs.filter(tab => tab.id !== 'search')

  const isActive = (id: MobileTabId, path: string) => (
    id === 'mine'
      ? MINE_PREFIXES.some(prefix => location.pathname.startsWith(prefix))
      : location.pathname === path
  )

  return (
    <nav className="bl-tabbar" aria-label="底部导航">
      <div className="bl-tabbar__inner">
        <div className="bl-dock">
          {dockTabs.map(({ id, path }) => {
            const Icon = icons[id]
            const active = isActive(id, path)
            return (
              <NavLink key={path} to={path} className={`bl-tab ${active ? 'is-on' : ''}`}>
                <motion.span
                  whileTap={{ scale: 0.88 }}
                  style={{ display: 'grid', placeItems: 'center' }}
                >
                  <Icon size={20} strokeWidth={active ? 2.2 : 1.9} fill="none" />
                </motion.span>
                <span className="bl-tab__label">{SHORT_LABEL[id]}</span>
              </NavLink>
            )
          })}
        </div>
        {searchTab && (
          <NavLink
            to={searchTab.path}
            className={`bl-dock__search ${isActive('search', searchTab.path) ? 'is-on' : ''}`}
            aria-label="搜索"
          >
            <motion.span whileTap={{ scale: 0.9 }} style={{ display: 'grid', placeItems: 'center' }}>
              <Search size={21} strokeWidth={2} />
            </motion.span>
          </NavLink>
        )}
      </div>
    </nav>
  )
}
