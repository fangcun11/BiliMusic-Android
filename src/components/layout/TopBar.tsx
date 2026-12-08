import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Music2, Search, UserRound } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'

/**
 * 顶栏：品牌 + 搜索胶囊 + 账号入口。
 * 自带页内标题栏（PageHeader）或自有输入栏的路由不再叠加全局顶栏，避免两条横栏叠放。
 */

/** 隐藏全局顶栏的路由前缀（含各自子路由：/settings/:section、/playlists/:id、/favs/:folderId 等） */
const SHELLED_PREFIXES = [
  '/search',
  '/mine',
  '/recent',
  '/downloads',
  '/settings',
  '/favorites',
  '/playlists',
  '/subs',
  '/favs',
]

export default function TopBar() {
  const navigate = useNavigate()
  const location = useLocation()
  const { isLoggedIn, avatar, username } = useAuth()
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    // 页面保活后每个路由各自滚动，监听当前可见的那个容器
    const el = document.querySelector<HTMLElement>('.bl-route[data-active="1"]')
    if (!el) return
    const onScroll = () => setScrolled(el.scrollTop > 4)
    el.addEventListener('scroll', onScroll, { passive: true })
    onScroll()
    return () => el.removeEventListener('scroll', onScroll)
  }, [location.pathname])

  // 这些页面自带 PageHeader（搜索页自带输入栏、我的页自带账号头、最近页用自己的页头）；
  // 仅首页 /recommend 保留品牌顶栏，其余 tab 页与二级页都只保留各自一条页头
  if (SHELLED_PREFIXES.some(prefix => location.pathname.startsWith(prefix))) return null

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
          onClick={() => navigate('/mine')}
          aria-label={isLoggedIn ? username : '未登录 / 我的'}
          title={isLoggedIn ? username : '未登录 / 我的'}
        >
          {isLoggedIn && avatar ? <img src={avatar} alt="" /> : <UserRound size={17} />}
        </button>
      </div>
    </header>
  )
}
