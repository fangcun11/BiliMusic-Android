import { NavLink } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  Compass,
  Clock,
  Heart,
  Download,
  ListMusic,
  Search,
  Settings,
  type LucideIcon,
} from 'lucide-react'
import { useAppSettings } from '@/hooks/useAppSettings'
import { MOBILE_TABS, normalizeMobileTabs, type MobileTabId } from '@/utils/mobileTabs'

const icons: Record<MobileTabId, LucideIcon> = {
  recommend: Compass, search: Search, recent: Clock, favorites: Heart,
  playlists: ListMusic, downloads: Download, settings: Settings,
}

export default function TabBar() {
  const { settings } = useAppSettings()
  const selected = normalizeMobileTabs(settings.mobileTabs)
  const tabs = MOBILE_TABS.filter(tab => selected.includes(tab.id))
  const compact = tabs.length >= 6
  return (
    <nav
      className="mobile-tabbar"
      aria-label="底部导航"
      data-count={tabs.length}
      style={{
        flexShrink: 0,
        display: 'flex',
        alignItems: 'stretch',
        background: 'var(--player-bg)',
        backdropFilter: 'blur(30px) saturate(155%)',
        WebkitBackdropFilter: 'blur(30px) saturate(155%)',
        borderTop: '1px solid var(--player-border)',
        color: 'var(--player-text)',
        paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        zIndex: 50,
        fontFamily:
          "'SF Pro Display', '-apple-system', BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif",
      }}
    >
      {tabs.map(({ id, label, path }) => {
        const Icon = icons[id]
        return (
        <NavLink
          key={path}
          to={path}
          end={id === 'playlists'}
          style={{ textDecoration: 'none', flex: 1, minWidth: 0 }}
        >
          {({ isActive }) => (
            <motion.div
              whileTap={{ scale: 0.92 }}
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
                padding: '7px 0 6px',
                color: isActive ? 'var(--color-primary)' : 'var(--player-subtle-text)',
                cursor: 'pointer',
              }}
            >
              <Icon
                size={compact ? 20 : 22}
                strokeWidth={isActive ? 2.3 : 2}
                style={{ display: 'flex' }}
                fill={isActive && label === '喜欢' ? 'currentColor' : 'none'}
              />
              <span
                style={{
                  fontSize: 10,
                  fontWeight: isActive ? 650 : 500,
                  lineHeight: 1,
                  whiteSpace: 'nowrap',
                }}
              >
                {label}
              </span>
              <motion.div
                animate={{
                  opacity: isActive ? 1 : 0,
                  scaleX: isActive ? 1 : 0.4,
                }}
                transition={{ duration: 0.25 }}
                style={{
                  width: 16,
                  height: 3,
                  borderRadius: 2,
                  background: 'var(--color-primary)',
                  position: 'relative',
                  top: -1,
                }}
              />
            </motion.div>
          )}
        </NavLink>
      )})}
    </nav>
  )
}
