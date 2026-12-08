import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronRight,
  Clock,
  Download,
  FolderHeart,
  Heart,
  ListMusic,
  LogIn,
  LogOut,
  Search,
  Settings,
  Users,
} from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { useAppSettings } from '@/hooks/useAppSettings'
import { Page, PageHeader } from '@/components/bili/ui'
import { loadSubscriptions } from '@/services/subscriptions'
import { normalizeMobileTabs } from '@/utils/mobileTabs'
import {
  FAVORITES_CHANGED_EVENT,
  loadFavoriteTracks,
  loadPlaylists,
  PLAYLISTS_CHANGED_EVENT,
} from '@/utils/storage'

export default function Mine() {
  const navigate = useNavigate()
  const { isLoggedIn, username, avatar, logout, setShowLogin } = useAuth()
  const { settings } = useAppSettings()
  const [counts, setCounts] = useState({ favorites: 0, playlists: 0, subs: 0 })

  useEffect(() => {
    const sync = () => setCounts({
      favorites: loadFavoriteTracks().length,
      playlists: loadPlaylists().length,
      subs: loadSubscriptions().length,
    })
    sync()
    window.addEventListener(FAVORITES_CHANGED_EVENT, sync)
    window.addEventListener(PLAYLISTS_CHANGED_EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(FAVORITES_CHANGED_EVENT, sync)
      window.removeEventListener(PLAYLISTS_CHANGED_EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])

  // 底栏已包含「搜索」时，页首不再补搜索胶囊；仅当用户把搜索从底栏关掉才显示
  const showSearchPill = !normalizeMobileTabs(settings.mobileTabs).includes('search')

  // 头部数据行：大数字只在这里出现一次；点击跳到对应列表页
  const stats = [
    { label: '喜欢', path: '/favorites', aria: '进入我喜欢', count: counts.favorites },
    { label: '歌单', path: '/playlists', aria: '进入我的歌单', count: counts.playlists },
    { label: '订阅 UP', path: '/subs', aria: '进入订阅管理', count: counts.subs },
  ]

  // 工具型快捷入口：最近播放 / 本地；搜索由页首胶囊承载，全页只出现一次
  const quick = [
    { label: '最近播放', icon: Clock, onClick: () => navigate('/recent') },
    { label: '本地音乐', icon: Download, onClick: () => navigate('/downloads') },
  ]

  return (
    <Page>
      <PageHeader
        showBack={false}
        title="我的"
        actions={(
          <button type="button" className="bl-iconbtn" onClick={() => navigate('/settings')} aria-label="设置">
            <Settings size={18} />
          </button>
        )}
      />

      {showSearchPill && (
        <div className="bl-mine__top">
          <button
            type="button"
            className="bl-searchpill bl-mine__search"
            onClick={() => navigate('/search')}
            aria-label="搜索"
          >
            <Search size={15} />
            <span>搜索歌曲、UP主</span>
          </button>
        </div>
      )}

      <div className="bl-mine__hero">
        <div className="bl-mine__id">
          <div className="bl-mine__av">
            {isLoggedIn && avatar ? <img src={avatar} alt="" /> : <span>未</span>}
          </div>
          <div className="bl-mine__meta">
            <div className="bl-mine__nmrow">
              <span className="bl-mine__nm">{isLoggedIn ? username : '未登录'}</span>
              <span className="bl-mine__tag">{isLoggedIn ? 'B站账号' : '本地模式'}</span>
            </div>
            <div className="bl-mine__sub">
              {isLoggedIn ? '已登录，可播放收藏夹内容' : '登录后可同步收藏夹与账号数据'}
            </div>
          </div>
          {isLoggedIn ? (
            <button type="button" className="bl-mine__logout" onClick={logout}>
              <LogOut size={13} />
              退出
            </button>
          ) : (
            <button
              type="button"
              className="bl-mine__logout bl-mine__loginbtn"
              onClick={() => setShowLogin(true)}
              aria-label="登录 B站账号"
            >
              <LogIn size={13} />
              登录
            </button>
          )}
        </div>

        <div className="bl-mine__stats">
          {stats.map(item => (
            <button
              key={item.label}
              type="button"
              className="bl-mine__stat"
              aria-label={item.aria}
              onClick={() => navigate(item.path)}
            >
              <b>{item.count}</b>
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="bl-mine__quick">
        {quick.map(item => (
          <button key={item.label} type="button" className="bl-mine__q" onClick={item.onClick}>
            <item.icon size={18} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      <div className="bl-mine__h">我的服务</div>
      <div className="bl-mine__card">
        <button type="button" className="bl-me-entry" onClick={() => navigate('/favorites')}>
          <span className="bl-me-entry__ic"><Heart size={17} /></span>
          <span className="bl-me-entry__t">我喜欢<small>喜欢的歌曲</small></span>
          <ChevronRight size={15} className="bl-me-entry__go" />
        </button>
        <button type="button" className="bl-me-entry" onClick={() => navigate('/playlists')}>
          <span className="bl-me-entry__ic"><ListMusic size={17} /></span>
          <span className="bl-me-entry__t">我的歌单<small>自建与收藏的歌单</small></span>
          <ChevronRight size={15} className="bl-me-entry__go" />
        </button>
        <button type="button" className="bl-me-entry" onClick={() => navigate('/subs')}>
          <span className="bl-me-entry__ic"><Users size={17} /></span>
          <span className="bl-me-entry__t">订阅管理<small>本地订阅的 UP 主</small></span>
          <ChevronRight size={15} className="bl-me-entry__go" />
        </button>
        <button
          type="button"
          className={`bl-me-entry${isLoggedIn ? '' : ' is-locked'}`}
          onClick={() => (isLoggedIn ? navigate('/favs') : setShowLogin(true))}
        >
          <span className="bl-me-entry__ic"><FolderHeart size={17} /></span>
          <span className="bl-me-entry__t">
            B站收藏夹
            <small>{isLoggedIn ? '播放账号收藏夹里的视频' : '登录后可播放'}</small>
          </span>
          <ChevronRight size={15} className="bl-me-entry__go" />
        </button>
        <button type="button" className="bl-me-entry" onClick={() => navigate('/settings')}>
          <span className="bl-me-entry__ic"><Settings size={17} /></span>
          <span className="bl-me-entry__t">设置<small>播放、音效、下载、同步与外观</small></span>
          <ChevronRight size={15} className="bl-me-entry__go" />
        </button>
      </div>
    </Page>
  )
}
