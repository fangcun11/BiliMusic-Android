import { NavLink, useLocation } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  Clock,
  Download,
  Home,
  Search,
  UserRound,
  type LucideIcon,
} from 'lucide-react'
import { useAppSettings } from '@/hooks/useAppSettings'
import { MOBILE_TABS, normalizeMobileTabs, type MobileTabId } from '@/utils/mobileTabs'

const icons: Record<MobileTabId, LucideIcon> = {
  recommend: Home,
  search: Search,
  recent: Clock,
  downloads: Download,
  mine: UserRound,
}

export default function TabBar() {
  const { settings } = useAppSettings()
  const location = useLocation()
  const selected = normalizeMobileTabs(settings.mobileTabs)
  const tabs = MOBILE_TABS.filter(tab => selected.includes(tab.id))

  return (
    <nav className="bl-tabbar" aria-label="底部导航" data-count={tabs.length}>
      <div className="bl-tabbar__inner">
        {tabs.map(({ id, label, path }) => {
          const Icon = icons[id]
          const active = id === 'mine'
            ? ['/mine', '/settings', '/favorites', '/playlists', '/subs', '/favs'].some(prefix => location.pathname.startsWith(prefix))
            : location.pathname === path
          return (
            <NavLink key={path} to={path} className={`bl-tab ${active ? 'is-on' : ''}`}>
              <motion.span
                whileTap={{ scale: 0.88 }}
                style={{ display: 'grid', placeItems: 'center' }}
              >
                <Icon
                  size={tabs.length >= 6 ? 20 : 22}
                  strokeWidth={active ? 2.3 : 2}
                  fill="none"
                />
              </motion.span>
              <span>{label}</span>
            </NavLink>
          )
        })}
      </div>
    </nav>
  )
}
