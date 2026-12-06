/**
 * 返回键分发栈（Android 物理返回 / 手势返回）。
 *
 * 后注册的先执行（LIFO）：最上层的浮层先关，再退路由，最后退到后台。
 * 桌面与网页没有系统返回键，这些 handler 不会被触发。
 */
type BackHandler = () => boolean | void

const stack: { id: symbol; handler: BackHandler }[] = []

/** 压入一层，返回注销函数。handler 返回 false 表示本层不消费、继续向下询问。 */
export function pushBackHandler(handler: BackHandler): () => void {
  const id = Symbol('back-handler')
  stack.push({ id, handler })
  return () => {
    const index = stack.findIndex(entry => entry.id === id)
    if (index >= 0) stack.splice(index, 1)
  }
}

/** 自顶向下询问，返回 true 表示已被某一层消费。 */
export function dispatchBack(): boolean {
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    if (stack[index].handler() !== false) return true
  }
  return false
}
