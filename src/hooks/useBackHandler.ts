import { useEffect, useRef } from 'react'
import { pushBackHandler } from '@/services/backStack'

/**
 * 让「浮层 / 页面内的临时状态」响应 Android 返回键。
 *
 * active 为 true 时压栈，关闭时自动注销；handler 用 ref 保存，
 * 避免调用方传内联箭头函数导致反复进出栈。
 */
export function useBackHandler(handler: () => void, active = true) {
  const ref = useRef(handler)
  ref.current = handler

  useEffect(() => {
    if (!active) return
    return pushBackHandler(() => {
      ref.current()
    })
  }, [active])
}
