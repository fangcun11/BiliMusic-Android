import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import type { ReactNode } from 'react'

/**
 * 全站统一转场语言（审计 P2：转场语言不统一）。
 *
 * 转场参数唯一维护在本文件，路由切换与页内子视图都从这里取，页面不得各自写
 * 横向 / 纵向位移：
 * - 进入：opacity 0→1，上浮 8px；时长 0.20s，ease-out
 * - 退出：只淡出（opacity 1→0），不做横向 / 纵向位移
 * - 只动画 opacity + transform，不触发 layout，长列表切换也不掉帧
 * - 尊重系统 prefers-reduced-motion：减动效时直接落到终态，不跑过渡
 */

export const TRANSITION_ENTER_DURATION = 0.2
export const TRANSITION_EXIT_DURATION = 0.15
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
 * 路由切换转场：包在 MainLayout 的 Outlet 外层，tab 切换与进二级页都走这一套，
 * 不在每个页面里各写一遍。
 * 全屏播放页（NowPlaying）是 .bl-app 下的兄弟浮层，不在此包裹范围内，不受影响。
 */
export function RouteTransition({ routeKey, children }: { routeKey: string; children: ReactNode }) {
  const reducedMotion = useReducedMotion()
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={routeKey}
        className="bl-route"
        initial={reducedMotion ? false : { opacity: 0, y: ENTER_RISE }}
        animate={{ opacity: 1, y: 0 }}
        exit={
          reducedMotion
            ? { opacity: 1 }
            : { opacity: 0, transition: { duration: TRANSITION_EXIT_DURATION, ease: EASE_OUT } }
        }
        transition={{ duration: TRANSITION_ENTER_DURATION, ease: EASE_OUT }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  )
}
