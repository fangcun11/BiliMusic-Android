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
  Settings,
  Star,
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

  const quick = [
    { label: '本地缓存', icon: Download, onClick: () => navigate('/downloads') },
    { label: '最近播放', icon: Clock, onClick: () => navigate('/recent') },
    { label: '我的收藏', icon: Star, onClick: () => (isLoggedIn ? navigate('/favs') : setShowLogin(true)) },
    { label: '我喜欢', icon: Heart, onClick: () => navigate('/favorites') },
  ]

  return (
    <Page>
      <div className="bl-mine__hero">
        <div className="bl-mine__tools">
          <button type="button" className="bl-mine__tool" aria-label="设置" onClick={() => navigate('/settings')}>
            <Settings size={21} />
          </button>
        </div>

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
          <button
            type="button"
            className="bl-mine__logout"
            onClick={isLoggedIn ? logout : () => setShowLogin(true)}
          >
            {isLoggedIn ? <LogOut size={13} /> : <LogIn size={13} />}
            {isLoggedIn ? '退出' : '登录'}
          </button>
        </div>

        <div className="bl-mine__stats">
          <div><b>{counts.favorites}</b><span>喜欢</span></div>
          <div><b>{counts.playlists}</b><span>歌单</span></div>
          <div><b>{counts.subs}</b><span>订阅 UP</span></div>
        </div>
      </div>

      <button type="button" className="bl-mine__banner" onClick={() => navigate('/subs')}>
        <span className="bl-mine__banner-ic"><Users size={20} /></span>
        <span className="bl-mine__banner-t">
          已订阅 {counts.subs} 位 UP 主
          <small>首页就是他们的更新时间线</small>
        </span>
        <span className="bl-mine__banner-b">管理订阅</span>
      </button>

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
          className="bl-me-entry"
          onClick={() => (isLoggedIn ? navigate('/favs') : setShowLogin(true))}
        >
          <span className="bl-me-entry__ic"><FolderHeart size={17} /></span>
          <span className="bl-me-entry__t">
            B站收藏夹
            <small>{isLoggedIn ? '播放账号里收藏的视频' : '登录后可播放'}</small>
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
