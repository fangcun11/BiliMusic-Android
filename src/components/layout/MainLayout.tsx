import { Outlet, useLocation } from 'react-router-dom'
import { useEffect, useRef } from 'react'
import TitleBar from './TitleBar'
import TopBar from './TopBar'
import PlayerBar from './PlayerBar'
import TabBar from './TabBar'
import NowPlaying from '@/components/NowPlaying'
import { useNowPlaying } from '@/contexts/NowPlayingContext'
import { syncSystemBarsWithTheme } from '@/services/systemBars'

export default function MainLayout() {
  const location = useLocation()
  const viewRef = useRef<HTMLElement>(null)
  const { close: closePlayer, expanded } = useNowPlaying()

  // 路由切换：回到顶部，并收起全屏播放页（底栏切页后直接看到目标页面）
  useEffect(() => {
    viewRef.current?.scrollTo({ top: 0 })
    closePlayer()
  }, [location.pathname, closePlayer])

  // 系统栏图标跟随页面底色：播放页整层深色（浅色图标），其余跟主题走
  useEffect(() => {
    const apply = () => syncSystemBarsWithTheme(expanded)
    apply()
    const observer = new MutationObserver(apply)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [expanded])

  return (
    <div className="bl-app">
      <TitleBar />
      <TopBar />
      <main className="bl-view" id="bl-view" ref={viewRef}>
        <Outlet />
      </main>
      <PlayerBar />
      <TabBar />
      <NowPlaying />
    </div>
  )
}
