import { useLocation, useNavigate, useOutlet } from 'react-router-dom'
import { useEffect, useRef, type ReactNode } from 'react'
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
import { RouteActiveContext } from '@/contexts/RouteActiveContext'
import { syncSystemBarsWithTheme } from '@/services/systemBars'
import { dispatchBack } from '@/services/backStack'
import { trimCache } from '@/services/autoCache'
import { loadAppSettings } from '@/utils/storage'

/** 最多同时保活多少个路由：5 个底栏 tab + 少量二级页，超出按最近访问淘汰 */
const MAX_KEPT_PAGES = 8

/**
 * 纯重定向路由（App.tsx 里的 <Navigate to="/recommend" replace />）绝不能进保活缓存。
 * <Navigate> 的跳转写在「无依赖数组」的 useEffect 里，而保活节点会在每次路由变化时
 * 因 router context 传播而重渲染 —— 于是每切一次页都会被它 replace 回 /recommend，
 * 真机表现就是底栏怎么点都停在首页。
 */
const REDIRECT_PATHS = new Set(['/', '/discover'])

export default function MainLayout() {
  const location = useLocation()
  const navigate = useNavigate()
  const outlet = useOutlet()
  // react-router 的首条历史 key 是 'default'，据此判断还能不能后退
  const locationKeyRef = useRef(location.key)
  locationKeyRef.current = location.key
  const { close: closePlayer, expanded } = useNowPlaying()
  // 有歌时才显示迷你条，底部留白据此切换（见 .bl-view 的 data-playing 规则）
  const { currentTrack } = usePlayer()
  const hasTrack = Boolean(currentTrack)

  /**
   * 页面保活：访问过的路由保留挂载，切回时直接显示。
   * 页面不重新挂载 → 不重拉数据、不重载封面、滚动位置保留，
   * 也不会出现「先卸载再挂载」造成的闪白。useOutlet() 返回的节点自带
   * 该路由的 match / params 上下文，直接缓存渲染不会丢 useParams。
   */
  const pagesRef = useRef(new Map<string, ReactNode>())
  const orderRef = useRef<string[]>([])
  const path = location.pathname
  const keepAlive = !REDIRECT_PATHS.has(path)
  if (outlet && keepAlive) {
    pagesRef.current.set(path, outlet)
    const seen = orderRef.current.indexOf(path)
    if (seen >= 0) orderRef.current.splice(seen, 1)
    orderRef.current.push(path)
    while (orderRef.current.length > MAX_KEPT_PAGES) {
      const dropped = orderRef.current.shift()
      if (dropped && dropped !== path) pagesRef.current.delete(dropped)
    }
  }

  // 启动时按当前上限清一次：上次退出前的缓存可能已超过用户调小的容量
  useEffect(() => {
    const { cacheLimitMb } = loadAppSettings()
    void trimCache(cacheLimitMb)
  }, [])

  // 路由切换：收起全屏播放页（底栏切页后直接看到目标页面）；滚动位置由保活容器各自保留
  useEffect(() => {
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
      <main className="bl-view" id="bl-view">
        {Array.from(pagesRef.current).map(([cachedPath, element]) => {
          const active = cachedPath === path
          return (
            <div key={cachedPath} className="bl-route" data-active={active ? '1' : '0'} hidden={!active}>
              <RouteActiveContext.Provider value={active}>{element}</RouteActiveContext.Provider>
            </div>
          )
        })}
        {/* 重定向路由只渲染一次、立刻跳走，不进缓存（见 REDIRECT_PATHS） */}
        {outlet && !keepAlive ? (
          <div className="bl-route" data-active="1">
            <RouteActiveContext.Provider value>{outlet}</RouteActiveContext.Provider>
          </div>
        ) : null}
      </main>
      <PlayerBar />
      <TabBar />
      <NowPlaying />
      <ConfirmHost />
    </div>
  )
}
