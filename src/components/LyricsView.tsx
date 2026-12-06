import { useEffect, useLayoutEffect, useRef } from 'react'
import type { LyricLine } from '@/services/lyrics'

interface LyricsViewProps {
  lines: LyricLine[]
  currentTime: number
  synced: boolean
  onSeek: (time: number) => void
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

export default function LyricsView({ lines, currentTime, synced, onSeek }: LyricsViewProps) {
  const viewportRef = useRef<HTMLDivElement>(null)
  const userScrollingRef = useRef(false)
  const userScrollTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const active = synced ? activeIndexFor(lines, currentTime) : -1
  const posIndex = Math.max(active, 0)

  const scrollActiveLineIntoView = () => {
    const vp = viewportRef.current
    if (!vp) return
    const el = vp.querySelector<HTMLElement>(`[data-line="${posIndex}"]`)
    if (!el) return
    const nextTop = el.offsetTop + el.offsetHeight / 2 - vp.clientHeight / 2
    vp.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' })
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

  useEffect(() => () => {
    if (userScrollTimerRef.current) clearTimeout(userScrollTimerRef.current)
  }, [])

  const markUserScrolling = () => {
    userScrollingRef.current = true
    if (userScrollTimerRef.current) clearTimeout(userScrollTimerRef.current)
    userScrollTimerRef.current = setTimeout(() => { userScrollingRef.current = false }, 2600)
  }

  // 无时间戳：静态可滚动列表
  if (!synced) {
    return (
      <div className="bl-lyr__scroll">
        <div className="bl-lyr__pad">
          {lines.map((line, index) => (
            <p key={index} className="bl-ln is-near" style={{ cursor: 'default' }}>{line.text}</p>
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
      onTouchMove={markUserScrolling}
    >
      <div className="bl-lyr__pad">
        {lines.map((line, index) => {
          const distance = Math.abs(index - posIndex)
          const cls = index === active ? 'is-on' : distance === 1 ? 'is-near' : ''
          return (
            <div
              key={index}
              data-line={index}
              className={`bl-ln ${cls}`}
              onClick={() => onSeek(line.time)}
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
