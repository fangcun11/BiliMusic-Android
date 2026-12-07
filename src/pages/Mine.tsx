import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronRight,
  FolderHeart,
  Heart,
  ListMusic,
  LogIn,
  LogOut,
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

  return (
    <Page>
      <div className="bl-mine__hero">
        <button
          type="button"
          className="bl-mine__gear"
          aria-label="设置"
          onClick={() => navigate('/settings')}
        >
          <Settings size={18} />
        </button>
        <div className="bl-mine__id">
          <div className="bl-mine__av">
            {isLoggedIn && avatar ? <img src={avatar} alt="" /> : <span>未</span>}
          </div>
          <div className="bl-mine__meta">
            <div className="bl-mine__nm">{isLoggedIn ? username : '未登录'}</div>
            <div className="bl-mine__sub">{isLoggedIn ? 'B站账号已登录' : '登录后可同步收藏夹'}</div>
          </div>
          <Btn primary={!isLoggedIn} small onClick={isLoggedIn ? logout : () => setShowLogin(true)}>
            {isLoggedIn ? <LogOut size={12} /> : <LogIn size={12} />}
            {isLoggedIn ? '退出' : '登录'}
          </Btn>
        </div>
        <div className="bl-mine__stats">
          <div><b>{counts.favorites}</b><span>喜欢</span></div>
          <div><b>{counts.playlists}</b><span>歌单</span></div>
          <div><b>{counts.subs}</b><span>订阅 UP</span></div>
        </div>
      </div>

      <div className="bl-mine__sec">我的音乐</div>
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
      </div>

      <div className="bl-mine__sec">其他</div>
      <div className="bl-mine__card">
        <button type="button" className="bl-me-entry" onClick={() => navigate('/settings')}>
          <span className="bl-me-entry__ic"><Settings size={17} /></span>
          <span className="bl-me-entry__t">设置<small>播放、音效、下载、同步与外观</small></span>
          <ChevronRight size={15} className="bl-me-entry__go" />
        </button>
      </div>
    </Page>
  )
}
