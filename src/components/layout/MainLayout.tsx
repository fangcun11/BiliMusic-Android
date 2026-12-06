import { Outlet, useLocation } from 'react-router-dom'
import { useEffect, useRef } from 'react'
import TitleBar from './TitleBar'
import TopBar from './TopBar'
import PlayerBar from './PlayerBar'
import TabBar from './TabBar'
import NowPlaying from '@/components/NowPlaying'
import { useNowPlaying } from '@/contexts/NowPlayingContext'

export default function MainLayout() {
  const location = useLocation()
  const viewRef = useRef<HTMLElement>(null)
  const { close: closePlayer } = useNowPlaying()

  // 路由切换：回到顶部，并收起全屏播放页（底栏切页后直接看到目标页面）
  useEffect(() => {
    viewRef.current?.scrollTo({ top: 0 })
    closePlayer()
  }, [location.pathname, closePlayer])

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
