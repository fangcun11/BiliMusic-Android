import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Music2, Search, UserRound } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'

/**
 * 顶栏：品牌 + 搜索胶囊 + 账号入口。
 * 搜索页由页面自身的输入框接管，因此这里只在非搜索页显示。
 */
export default function TopBar() {
  const navigate = useNavigate()
  const location = useLocation()
  const { isLoggedIn, avatar, username } = useAuth()
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    const el = document.getElementById('bl-view')
    if (!el) return
    const onScroll = () => setScrolled(el.scrollTop > 4)
    el.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => el.removeEventListener('scroll', onScroll)
  }, [location.pathname])

  // 搜索页由页面自带输入框接管；「我的」页自带账号头部，不再需要全局顶栏
  if (location.pathname.startsWith('/search') || location.pathname === '/mine') return null

  return (
    <header className="bl-top" style={{ boxShadow: scrolled ? '0 2px 8px rgba(24,25,28,.06)' : 'none', borderBottomColor: scrolled ? 'transparent' : undefined }}>
      <div className="bl-top__bar">
        <span className="bl-logo"><Music2 size={17} strokeWidth={2.4} /></span>
        <span className="bl-brand">
          BiliMusic<small>音乐</small>
        </span>
        <button type="button" className="bl-searchpill" onClick={() => navigate('/search')} aria-label="搜索">
          <Search size={15} />
          <span>搜索歌曲、UP主</span>
        </button>
        <button
          type="button"
          className="bl-avatar"
          onClick={() => navigate('/settings')}
          aria-label={isLoggedIn ? username : '登录'}
          title={isLoggedIn ? username : '登录 / 我的'}
        >
          {isLoggedIn && avatar ? <img src={avatar} alt="" /> : <UserRound size={17} />}
        </button>
      </div>
    </header>
  )
}
