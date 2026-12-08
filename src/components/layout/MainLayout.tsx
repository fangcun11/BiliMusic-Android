import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useEffect, useLayoutEffect, useRef } from 'react'
import { App as CapApp } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import type { PluginListenerHandle } from '@capacitor/core'
import TitleBar from './TitleBar'
import TopBar from './TopBar'
import PlayerBar from './PlayerBar'
import TabBar from './TabBar'
import NowPlaying from '@/components/NowPlaying'
import { useNowPlaying } from '@/contexts/NowPlayingContext'
import { usePlayer } from '@/contexts/PlayerContext'
import { ConfirmHost } from '@/components/bili/Confirm'
import { RouteTransition } from '@/components/bili/Transitions'
import { syncSystemBarsWithTheme } from '@/services/systemBars'
import { dispatchBack } from '@/services/backStack'
import { trimCache } from '@/services/autoCache'
import { loadAppSettings } from '@/utils/storage'

export default function MainLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const viewRef = useRef<HTMLElement>(null)
  // react-router 的首条历史 key 是 'default'，据此判断还能不能后退
  const locationKeyRef = useRef(location.key)
  locationKeyRef.current = location.key
  const { close: closePlayer, expanded } = useNowPlaying()
  // 有歌时才显示迷你条，底部留白据此切换（见 .bl-view 的 data-playing 规则）
  const { currentTrack } = usePlayer()
  const hasTrack = Boolean(currentTrack)

  // 启动时按当前上限清一次：上次退出前的缓存可能已超过用户调小的容量
  useEffect(() => {
    const { cacheLimitMb } = loadAppSettings()
    void trimCache(cacheLimitMb)
  }, [])

  // 路由切换：在首帧绘制前回到顶部，并收起全屏播放页（底栏切页后直接看到目标页面）
  useLayoutEffect(() => {
    const view = viewRef.current
    if (view) view.scrollTop = 0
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

  // Android 返回键：先关最上层浮层，再退路由，到根路由后退到后台（保留播放）
  useEffect(() => {
    if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return
    let handle: PluginListenerHandle | undefined
    let disposed = false
    void CapApp.addListener('backButton', () => {
      if (dispatchBack()) return
      if (locationKeyRef.current !== 'default') {
        navigate(-1)
        return
      }
      void CapApp.minimizeApp()
    }).then(created => {
      if (disposed) void created.remove()
      else handle = created
    })
    return () => {
      disposed = true
      void handle?.remove()
    }
  }, [navigate])

  return (
    <div className="bl-app" data-playing={hasTrack ? '1' : '0'}>
      <TitleBar />
      <TopBar />
      <main className="bl-view" id="bl-view" ref={viewRef}>
        <RouteTransition>
          <Outlet />
        </RouteTransition>
      </main>
      <PlayerBar />
      <TabBar />
      <NowPlaying />
      <ConfirmHost />
    </div>
  )
}
