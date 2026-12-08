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

/** 「我的」归属的子页前缀：设置（含 /settings/:section）、我喜欢、歌单、订阅、收藏夹（含 /favs/:folderId） */
const MINE_PREFIXES = ['/mine', '/settings', '/favorites', '/playlists', '/subs', '/favs']

export default function TabBar() {
  const { settings } = useAppSettings()
  const location = useLocation()
  // normalizeMobileTabs 保证至少 3 项且必含「我的」
  const selected = normalizeMobileTabs(settings.mobileTabs)
  const tabs = MOBILE_TABS.filter(tab => selected.includes(tab.id))

  return (
    <nav className="bl-tabbar" aria-label="底部导航">
      <div className="bl-tabbar__inner">
        {tabs.map(({ id, label, path }) => {
          const Icon = icons[id]
          const active = id === 'mine'
            ? MINE_PREFIXES.some(prefix => location.pathname.startsWith(prefix))
            : location.pathname === path
          return (
            <NavLink key={path} to={path} className={`bl-tab ${active ? 'is-on' : ''}`}>
              <motion.span
                whileTap={{ scale: 0.88 }}
                style={{ display: 'grid', placeItems: 'center' }}
              >
                <Icon
                  size={22}
                  strokeWidth={active ? 2.3 : 2}
                  fill="none"
                />
              </motion.span>
              <span className="bl-tab__label">{label}</span>
            </NavLink>
          )
        })}
      </div>
    </nav>
  )
}
