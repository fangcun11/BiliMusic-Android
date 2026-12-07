import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ChevronRight,
  FolderHeart,
  Heart,
  ListMusic,
  LogIn,
  LogOut,
  Settings2,
  UserRound,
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
      <div className="bl-me-hd">
        <div className="bl-me-hd__av">
          {isLoggedIn && avatar ? <img src={avatar} alt="" /> : <UserRound size={26} />}
        </div>
        <div className="bl-me-hd__main">
          <div className="bl-me-hd__nm">{isLoggedIn ? username : '未登录'}</div>
          <div className="bl-me-hd__sub">{isLoggedIn ? '已登录 B站账号' : '登录后可播放收藏夹与云端数据'}</div>
        </div>
        <Btn primary={!isLoggedIn} small onClick={isLoggedIn ? logout : () => setShowLogin(true)}>
          {isLoggedIn ? <LogOut size={13} /> : <LogIn size={13} />}
          {isLoggedIn ? '退出' : '登录'}
        </Btn>
      </div>

      <div className="bl-me-stats">
        <div><b>{counts.favorites}</b><span>喜欢</span></div>
        <div><b>{counts.playlists}</b><span>歌单</span></div>
        <div><b>{counts.subs}</b><span>订阅</span></div>
      </div>

      <div className="bl-mine__grid">
        <button type="button" className="bl-mine__cell" onClick={() => navigate('/favorites')}>
          <span className="bl-mine__ic"><Heart size={19} /></span>
          <span className="bl-mine__t">我喜欢</span>
          <span className="bl-mine__n">{counts.favorites} 首</span>
        </button>
        <button type="button" className="bl-mine__cell" onClick={() => navigate('/playlists')}>
          <span className="bl-mine__ic"><ListMusic size={19} /></span>
          <span className="bl-mine__t">我的歌单</span>
          <span className="bl-mine__n">{counts.playlists} 个</span>
        </button>
        <button type="button" className="bl-mine__cell" onClick={() => navigate('/subs')}>
          <span className="bl-mine__ic"><Users size={19} /></span>
          <span className="bl-mine__t">订阅管理</span>
          <span className="bl-mine__n">{counts.subs} 位 UP</span>
        </button>
        <button
          type="button"
          className="bl-mine__cell"
          onClick={() => (isLoggedIn ? navigate('/favs') : setShowLogin(true))}
        >
          <span className="bl-mine__ic"><FolderHeart size={19} /></span>
          <span className="bl-mine__t">B站收藏夹</span>
          <span className="bl-mine__n">{isLoggedIn ? '已登录' : '需登录'}</span>
        </button>
      </div>

      <div className="bl-mine__list">
        <button type="button" className="bl-me-entry" onClick={() => navigate('/settings')}>
          <span className="bl-me-entry__ic"><Settings2 size={20} /></span>
          <span className="bl-me-entry__t">
            设置
            <small>播放、音效、下载、同步与外观</small>
          </span>
          <ChevronRight size={16} className="bl-me-entry__go" />
        </button>
      </div>
    </Page>
  )
}
