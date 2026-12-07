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
import { Btn, Page } from '@/components/bili/ui'
import { loadSubscriptions } from '@/services/subscriptions'
import {
  FAVORITES_CHANGED_EVENT,
  loadFavoriteTracks,
  loadPlaylists,
  PLAYLISTS_CHANGED_EVENT,
} from '@/utils/storage'

export default function Mine() {
  const navigate = useNavigate()
  const { isLoggedIn, username, avatar, logout, setShowLogin } = useAuth()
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

  // 工具型快捷入口：最近播放 / 本地音乐；搜索由页首胶囊承载，全页只出现一次
  const quick = [
    { label: '最近播放', icon: Clock, onClick: () => navigate('/recent') },
    { label: '本地音乐', icon: Download, onClick: () => navigate('/downloads') },
  ]

  return (
    <Page>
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
          {isLoggedIn && (
            <button type="button" className="bl-mine__logout" onClick={logout}>
              <LogOut size={13} />
              退出
            </button>
          )}
        </div>

        <div className="bl-mine__stats">
          <div><b>{counts.favorites}</b><span>喜欢</span></div>
          <div><b>{counts.playlists}</b><span>歌单</span></div>
          <div><b>{counts.subs}</b><span>订阅 UP</span></div>
        </div>
      </div>

      <div className="bl-mine__quick">
        {quick.map(item => (
          <button key={item.label} type="button" className="bl-mine__q" onClick={item.onClick}>
            <item.icon size={24} />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      <div className="bl-mine__h">我的服务</div>
      <div className="bl-mine__card">
        <button type="button" className="bl-me-entry" onClick={() => navigate('/favorites')}>
          <span className="bl-me-entry__ic"><Heart size={17} /></span>
          <span className="bl-me-entry__t">我喜欢<small>{counts.favorites} 首歌曲</small></span>
          <span className="bl-mine__rn">{counts.favorites}</span>
          <ChevronRight size={15} className="bl-me-entry__go" />
        </button>
        <button type="button" className="bl-me-entry" onClick={() => navigate('/playlists')}>
          <span className="bl-me-entry__ic"><ListMusic size={17} /></span>
          <span className="bl-me-entry__t">我的歌单<small>{counts.playlists} 个歌单</small></span>
          <span className="bl-mine__rn">{counts.playlists}</span>
          <ChevronRight size={15} className="bl-me-entry__go" />
        </button>
        <button type="button" className="bl-me-entry" onClick={() => navigate('/subs')}>
          <span className="bl-me-entry__ic"><Users size={17} /></span>
          <span className="bl-me-entry__t">订阅管理<small>本地订阅的 UP 主</small></span>
          <span className="bl-mine__rn">{counts.subs}</span>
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

      {!isLoggedIn && (
        <div className="bl-mine__login">
          <Btn primary onClick={() => setShowLogin(true)}>
            <LogIn size={14} />
            登录 B站账号
          </Btn>
        </div>
      )}
    </Page>
  )
}
