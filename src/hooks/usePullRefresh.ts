import { useEffect, useRef } from 'react'
import { haptic, warmHaptics } from '@/utils/haptics'

/** 下拉超过这个距离才触发刷新（与 Apple Music / B站 的手感一致） */
const TRIGGER = 64
/** 阻尼后的最大下拉距离 */
const MAX = 88

/**
 * 页面级下拉刷新：只在当前激活路由、滚动到顶、向下拖时接管手势。
 * 内容跟手位移，松手低于阈值回弹，超过阈值转圈并执行 onRefresh。
 */
export function usePullRefresh(onRefresh: () => Promise<void> | void, active = true) {
  const handler = useRef(onRefresh)
  handler.current = onRefresh

  useEffect(() => {
    if (!active) return
    const host = document.querySelector<HTMLElement>('.bl-route[data-active="1"]')
    const page = host?.querySelector<HTMLElement>('.bl-page')
    if (!host || !page) return

    const indicator = document.createElement('div')
    indicator.className = 'bl-pull'
    indicator.innerHTML = '<span class="bl-pull__ring" aria-hidden="true"></span>'
    host.appendChild(indicator)

    let startY: number | null = null
    let pull = 0
    let busy = false
    let armed = false
    warmHaptics()

    const paint = (value: number, animate: boolean) => {
      pull = value
      page.style.transition = animate ? 'transform .34s cubic-bezier(.22,1,.36,1)' : 'none'
      page.style.transform = value > 0.5 ? `translateY(${value.toFixed(1)}px)` : ''
      indicator.style.opacity = String(Math.min(value / TRIGGER, 1))
      indicator.style.transform = `translateX(-50%) scale(${(0.7 + Math.min(value / TRIGGER, 1) * 0.3).toFixed(3)}) rotate(${value * 2.4}deg)`
    }

    const finish = () => {
      busy = false
      indicator.classList.remove('is-busy')
      paint(0, true)
    }

    const onStart = (event: TouchEvent) => {
      if (busy || host.scrollTop > 0 || event.touches.length !== 1) return
      startY = event.touches[0].clientY
    }

    const onMove = (event: TouchEvent) => {
      if (busy || startY === null) return
      const dy = event.touches[0].clientY - startY
      if (dy <= 0 || host.scrollTop > 0) {
        if (pull !== 0) paint(0, false)
        return
      }
      const damped = Math.min((dy * MAX) / (dy + MAX), MAX)
      // 越过触发阈值的瞬间给一次轻震（MeiloX 的 GestureThresholdActivate）
      if (!armed && damped >= TRIGGER * 0.92) { armed = true; haptic('tick') }
      else if (armed && damped < TRIGGER * 0.6) armed = false
      paint(damped, false)
    }

    const onEnd = () => {
      if (busy || startY === null) return
      startY = null
      if (pull < TRIGGER) {
        paint(0, true)
        return
      }
      busy = true
      armed = false
      haptic('light')
      indicator.classList.add('is-busy')
      paint(TRIGGER, true)
      Promise.resolve(handler.current())
        .catch(() => undefined)
        .finally(() => window.setTimeout(finish, 240))
    }

    host.addEventListener('touchstart', onStart, { passive: true })
    host.addEventListener('touchmove', onMove, { passive: true })
    host.addEventListener('touchend', onEnd)
    host.addEventListener('touchcancel', onEnd)

    return () => {
      host.removeEventListener('touchstart', onStart)
      host.removeEventListener('touchmove', onMove)
      host.removeEventListener('touchend', onEnd)
      host.removeEventListener('touchcancel', onEnd)
      page.style.transition = ''
      page.style.transform = ''
      indicator.remove()
    }
  }, [active])
}
