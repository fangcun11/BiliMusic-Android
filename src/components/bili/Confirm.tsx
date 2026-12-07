import { useEffect, useState } from 'react'
import { Btn, Sheet } from './ui'

/**
 * 统一确认弹层：替代 window.confirm，避免系统弹窗打断视觉、也无法做红色危险按钮。
 * 用法：`if (!(await confirmAction({ title: '删除歌单？', danger: true }))) return`
 */
export type ConfirmOptions = {
  title: string
  desc?: string
  confirmLabel?: string
  cancelLabel?: string
  /** 删除类操作用红色确认按钮 */
  danger?: boolean
}

type ConfirmState = (ConfirmOptions & { resolve: (value: boolean) => void }) | null

const listeners = new Set<(state: ConfirmState) => void>()
let current: ConfirmState = null

function publish(next: ConfirmState) {
  current = next
  listeners.forEach(listener => listener(next))
}

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  // 同一时刻只允许一个确认框：先到先决（返回 false），避免叠层
  if (current) current.resolve(false)
  return new Promise(resolve => {
    publish({ ...options, resolve })
  })
}

/** 挂在 MainLayout 里，全局只有一个实例 */
export function ConfirmHost() {
  const [state, setState] = useState<ConfirmState>(null)

  useEffect(() => {
    listeners.add(setState)
    return () => {
      listeners.delete(setState)
    }
  }, [])

  const settle = (value: boolean) => {
    state?.resolve(value)
    publish(null)
  }

  return (
    <Sheet
      open={Boolean(state)}
      title={state?.title ?? ''}
      onClose={() => settle(false)}
      footer={(
        <div className="bl-cf__foot">
          <Btn ghost onClick={() => settle(false)}>{state?.cancelLabel ?? '取消'}</Btn>
          <Btn
            primary={!state?.danger}
            danger={state?.danger}
            onClick={() => settle(true)}
          >
            {state?.confirmLabel ?? '确定'}
          </Btn>
        </div>
      )}
    >
      <p className="bl-cf__desc">{state?.desc ?? ''}</p>
    </Sheet>
  )
}
