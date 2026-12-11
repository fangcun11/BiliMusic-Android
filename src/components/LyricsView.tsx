import { useEffect, useLayoutEffect, useRef } from 'react'
import type { LyricLine } from '@/services/lyrics'

interface LyricsViewProps {
  lines: LyricLine[]
  currentTime: number
  synced: boolean
  onSeek: (time: number) => void
  /** 歌词底部热区（MeiloX controlsGesture）：单击切换播放控件显隐 */
  onToggleChrome?: () => void
  /** 控件显隐状态：变化后（收起/展开动画结束）需要重新居中焦点行 */
  chromeQuiet?: boolean
  /** MeiloX nestedScroll：歌词上滑收起控件、下滑展开控件 */
  onChromeGesture?: (hide: boolean) => void
}

// 二分：返回最后一个 time <= t 的下标
function activeIndexFor(lines: LyricLine[], t: number): number {
  let lo = 0
  let hi = lines.length - 1
  let res = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].time <= t) {
      res = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return res
}

export default function LyricsView({ lines, currentTime, synced, onSeek, onToggleChrome, chromeQuiet, onChromeGesture }: LyricsViewProps) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const userScrollingRef = useRef(false)
  const userScrollTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const active = synced ? activeIndexFor(lines, currentTime) : -1
  // 还没唱到第一句时，焦点落在第一句（MeiloX 的 focusIndex 同样兜底到首行）
  const focusIndex = Math.max(active, 0)
  const posIndex = focusIndex

  const rafRef = useRef<number | undefined>(undefined)
  const rowAnimRef = useRef<Array<{ el: HTMLElement; x: number; v: number; delay: number }>>([])

  // MeiloX LyricRowMotion：列表瞬移到目标，各行按 50ms/行 错峰用 spring(0.9, 100) 归位
  const staggerRowsIntoPlace = (rows: HTMLElement[], focus: number, distToTarget: number[]) => {
    const now = performance.now()
    const items = rows.map((el, i) => ({ el, x: distToTarget[i], v: 0, delay: 0 }))
    // rank：距焦点越近越早，backward 时步长减半（MeiloX LyricRowStaggerStepMillis）
    const order = items
      .map((_it, i) => ({ i, d: Math.abs(i - focus) }))
      .sort((a, b) => a.d - b.d)
    order.forEach(({ i }, rank) => { items[i].delay = Math.max(0, rank - 1) * 50 })
    rowAnimRef.current = items.filter(it => Math.abs(it.x) > 0.5)
    rowAnimRef.current.forEach(it => { it.el.style.willChange = 'transform' })
    const k = 100
    const c = 18
    let last = now
    const step = (t: number) => {
      const dt = Math.min(0.032, (t - last) / 1000)
      last = t
      let alive = false
      for (const it of rowAnimRef.current) {
        if (t - now < it.delay) { alive = true; continue }
        // 半隐式欧拉：a = -k*x - c*v
        const a = -k * it.x - c * it.v
        it.v += a * dt
        it.x += it.v * dt
        if (Math.abs(it.x) < 0.4 && Math.abs(it.v) < 4) {
          it.el.style.transform = ''
          it.el.style.willChange = ''
          it.x = 0
          it.v = 0
        } else {
          it.el.style.transform = `translate3d(0, ${it.x.toFixed(2)}px, 0)`
          alive = true
        }
      }
      if (alive) rafRef.current = requestAnimationFrame(step)
      else rowAnimRef.current = []
    }
    rafRef.current = requestAnimationFrame(step)
  }

  const clearRowTransforms = () => {
    rowAnimRef.current.forEach(it => { it.el.style.transform = ''; it.el.style.willChange = '' })
    rowAnimRef.current = []
  }

  const scrollActiveLineIntoView = () => {
    const vp = viewportRef.current
    if (!vp) return
    const el = vp.querySelector<HTMLElement>(`[data-line="${posIndex}"]`)
    if (!el) return
    // offsetTop 会相对外层播放页计算，改用相对视口的矩形，避免多滚一个 header
    // 焦点行锚定在屏幕固定高度（MeiloX 的 lyricOffset 思路），控件展开/收起都不会让焦点上下漂
    const elRect = el.getBoundingClientRect()
    const vpRect = vp.getBoundingClientRect()
    const anchorY = window.innerHeight * 0.47
    const target = Math.max(0, vp.scrollTop + (elRect.top - vpRect.top) + elRect.height / 2 - (anchorY - vpRect.top))
    if (Math.abs(target - vp.scrollTop) < 1) return
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    clearRowTransforms()

    const rows = Array.from(vp.querySelectorAll<HTMLElement>('[data-line]'))
    const before = rows.map(row => row.getBoundingClientRect().top)
    vp.scrollTop = target
    const after = rows.map(row => row.getBoundingClientRect().top)
    const viewportH = vp.clientHeight
    const shifts = before.map((top, i) => {
      const d = top - after[i]
      // 跨屏跳转（换歌/长跳）直接到位，只让视口内的行做错峰
      return Math.abs(d) > viewportH ? 0 : d
    })
    const focusIndex = rows.findIndex(row => row.dataset.line === String(posIndex))
    if (rows.length && shifts.some(v => Math.abs(v) > 0.5)) {
      staggerRowsIntoPlace(rows, Math.max(focusIndex, 0), shifts)
    }
  }

  // 当前行变化 → 自动滚动到视口中间；用户手动滚动时短暂让出控制权。
  useLayoutEffect(() => {
    if (!synced || userScrollingRef.current) return
    scrollActiveLineIntoView()
  }, [posIndex, lines, synced])

  useEffect(() => {
    if (!synced) return
    const recompute = () => scrollActiveLineIntoView()
    window.addEventListener('resize', recompute)
    return () => window.removeEventListener('resize', recompute)
  }, [posIndex, synced])

  // 收起/展开控件是 0.32s 的高度过渡，动画结束后再对一次中心，避免停在过渡中途的位置
  useEffect(() => {
    if (!synced) return
    const timer = setTimeout(() => {
      userScrollingRef.current = false
      scrollActiveLineIntoView()
    }, 420)
    return () => clearTimeout(timer)
  }, [chromeQuiet, synced])

  // 歌词视口尺寸变化（收起/展开控件、横竖屏）后重新把焦点行放回中心
  useEffect(() => {
    const vp = viewportRef.current
    if (!vp || !synced) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const ro = new ResizeObserver(() => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        userScrollingRef.current = false
        scrollActiveLineIntoView()
      }, 60)
    })
    ro.observe(vp)
    return () => { ro.disconnect(); if (timer) clearTimeout(timer) }
  }, [synced, posIndex])

  useEffect(() => () => {
    if (userScrollTimerRef.current) clearTimeout(userScrollTimerRef.current)
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    clearRowTransforms()
  }, [])

  // 歌词加载完成 / 进入歌词页时强制对齐焦点行（WebView 里点击会误触发 touchmove 标记）
  useEffect(() => {
    if (!synced || lines.length === 0) return
    userScrollingRef.current = false
    scrollActiveLineIntoView()
    const timer = setTimeout(() => {
      userScrollingRef.current = false
      scrollActiveLineIntoView()
    }, 340)
    return () => clearTimeout(timer)
  }, [lines.length, synced])

  // 点击落在歌词视口最底部 56px → 视为“切换控件”，而不是选句
  const tapIsChromeZone = (clientY: number) => {
    const vp = viewportRef.current
    if (!vp) return false
    const rect = vp.getBoundingClientRect()
    return clientY > rect.bottom - 56
  }

  const markUserScrolling = () => {
    userScrollingRef.current = true
    if (userScrollTimerRef.current) clearTimeout(userScrollTimerRef.current)
    userScrollTimerRef.current = setTimeout(() => { userScrollingRef.current = false }, 2600)
  }

  // MeiloX nestedScrollConnection：位移 < -10 收起控件，> 10 展开（按一次手势只判一次）
  const gestureRef = useRef<{ y: number; done: boolean } | null>(null)
  const onTouchStart = (event: React.TouchEvent) => {
    gestureRef.current = { y: event.touches[0].clientY, done: false }
  }
  const onTouchMoveGesture = (event: React.TouchEvent) => {
    markUserScrolling()
    const start = gestureRef.current
    if (!start || start.done || !onChromeGesture) return
    const delta = event.touches[0].clientY - start.y
    if (Math.abs(delta) < 12) return
    start.done = true
    onChromeGesture(delta < 0)
  }

  // 无时间戳：静态可滚动列表
  if (!synced) {
    return (
      <div className="bl-lyr__scroll">
        <div className="bl-lyr__pad">
          {lines.map((line, index) => (
            <p key={index} className="bl-ln is-off" style={{ cursor: 'default' }}>{line.text}</p>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div
      ref={viewportRef}
      className="bl-lyr__scroll"
      onWheel={markUserScrolling}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMoveGesture}
    >
      <div className="bl-lyr__pad">
        {lines.map((line, index) => {
          const focused = index === focusIndex
          const cls = focused ? 'is-on' : 'is-off'
          // 距离当前行的级数决定虚化强度（MeiloX: min(dist,4) 级），当前行始终清晰
          const dist = focused ? 0 : Math.min(Math.abs(index - focusIndex), 4)
          return (
            <div
              key={index}
              data-line={index}
              className={`bl-ln ${cls}`}
              style={dist ? { filter: `blur(${(dist * 0.6).toFixed(1)}px)` } : undefined}
              onClick={(event) => {
                if (onToggleChrome && tapIsChromeZone(event.clientY)) { onToggleChrome(); return }
                onSeek(line.time)
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(event) => { if (event.key === 'Enter') onSeek(line.time) }}
            >
              {line.text}
            </div>
          )
        })}
      </div>
    </div>
  )
}
