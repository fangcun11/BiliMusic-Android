import { NavLink, useLocation } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  Clock,
  Download,
  Heart,
  Home,
  ListMusic,
  Search,
  Settings,
  type LucideIcon,
} from 'lucide-react'
import { useAppSettings } from '@/hooks/useAppSettings'
import { MOBILE_TABS, normalizeMobileTabs, type MobileTabId } from '@/utils/mobileTabs'

const icons: Record<MobileTabId, LucideIcon> = {
  recommend: Home,
  search: Search,
  recent: Clock,
  favorites: Heart,
  playlists: ListMusic,
  downloads: Download,
  settings: Settings,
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
          const active = id === 'playlists'
            ? location.pathname.startsWith('/playlists')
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
                  fill={active && id === 'favorites' ? 'currentColor' : 'none'}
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
