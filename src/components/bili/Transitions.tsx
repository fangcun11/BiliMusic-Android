import { useReducedMotion } from 'framer-motion'
import type { ReactNode } from 'react'

/**
 * 全站统一转场语言。
 *
 * 页内子视图（搜索空间 / 加载 / 结果 / 空态）共用 useViewMotion：
 * - 进入：opacity 0→1，上浮 8px；时长 0.20s，ease-out
 * - 退出：只淡出（opacity 1→0），不做横向 / 纵向位移
 * - 只动画 opacity + transform，不触发 layout
 * - 尊重系统 prefers-reduced-motion：减动效时直接落到终态，不跑过渡
 *
 * 路由切换不再做淡出 / 淡入：旧页面退出到新页面进场之间会出现一整段空屏，
 * 在移动端 WebView 上就是肉眼可见的闪白。tab 与二级页改为瞬时切换。
 */

export const TRANSITION_ENTER_DURATION = 0.2
const ENTER_RISE = 8

const EASE_OUT = 'easeOut' as const

/** 页内子视图（搜索 UP 主空间 / 加载中 / 结果 / 空态）共用的 motion props */
export function useViewMotion() {
  const reducedMotion = useReducedMotion()
  return {
    initial: reducedMotion ? false : { opacity: 0, y: ENTER_RISE },
    animate: { opacity: 1, y: 0 },
    exit: reducedMotion ? { opacity: 1 } : { opacity: 0 },
    transition: { duration: TRANSITION_ENTER_DURATION, ease: EASE_OUT },
  }
}

/**
 * 路由切换包裹层：只保留布局容器，不做淡入淡出。
 * 全屏播放页（NowPlaying）是 .bl-app 下的兄弟浮层，不在此包裹范围内。
 */
export function RouteTransition({ children }: { children: ReactNode }) {
  return <div className="bl-route">{children}</div>
}
