import { createContext, useContext } from 'react'

/**
 * 页面保活（keep-alive）下，当前路由是否处于可见状态。
 *
 * MainLayout 会把访问过的路由保留挂载、只隐藏非当前页，页面因此不会重新挂载，
 * 需要「回到这个 tab 时重新读一次本地数据」的页面用 useRouteActive() 判断。
 * 不在保活容器里的组件（例如全屏播放页）取默认值 true。
 */
export const RouteActiveContext = createContext(true)

export function useRouteActive(): boolean {
  return useContext(RouteActiveContext)
}
