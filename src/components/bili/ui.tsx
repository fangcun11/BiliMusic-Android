import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { ChevronDown, ChevronLeft, Loader2, MoreHorizontal, Music, Play, X } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { Track } from '@/types'
import { formatCount, formatDuration } from '@/utils/format'
import { useBackHandler } from '@/hooks/useBackHandler'
import { subscribeSpectrum } from '@/services/audioFx'

/** 页面容器：统一最大宽度与底部留白。 */
export function Page({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`bl-page ${className}`}>{children}</div>
}

/**
 * 二级页返回：有历史就后退，直接开链接（首条历史 key === 'default'）时回到归属页。
 * 返回键本身由 MainLayout 的路由栈接管，这里只服务于页内返回按钮。
 */
export function usePageBack(fallback = '/mine') {
  const navigate = useNavigate()
  const location = useLocation()
  return () => {
    if (location.key !== 'default') navigate(-1)
    else navigate(fallback, { replace: true })
  }
}

/**
 * 二级页统一标题栏：左返回、中间标题（可带副标题）、右操作。
 * 页面内的返回入口都走这里，避免各页各写一套。
 */
export function PageHeader({
  title,
  subtitle,
  actions,
  backTo = '/mine',
  showBack = true,
  sticky = true,
}: {
  title: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  backTo?: string
  showBack?: boolean
  sticky?: boolean
}) {
  const goBack = usePageBack(backTo)
  const headerRef = useRef<HTMLElement | null>(null)
  const [shrunk, setShrunk] = useState(false)

  // 一级页大标题随滚动收缩进导航栏（iOS Large Title 行为）
  useEffect(() => {
    if (!sticky || showBack) return
    const host = headerRef.current?.closest('.bl-route') as HTMLElement | null
    if (!host) return
    let raf = 0
    const onScroll = () => {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        setShrunk(host.scrollTop > 32)
      })
    }
    onScroll()
    host.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      host.removeEventListener('scroll', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [sticky, showBack])

  return (
    <header
      ref={headerRef}
      className={`bl-ph ${sticky ? 'is-sticky' : ''} ${showBack ? '' : 'is-hero'} ${shrunk ? 'is-shrunk' : ''}`}
    >
      {showBack ? (
        <button type="button" className="bl-ph__back" aria-label="返回" onClick={goBack}>
          <ChevronLeft size={20} />
        </button>
      ) : null}
      <div className="bl-ph__tt">
        <h1>{title}</h1>
        {subtitle ? <small>{subtitle}</small> : null}
      </div>
      {actions ? <div className="bl-ph__acts">{actions}</div> : null}
    </header>
  )
}

export function Spinner({ size = 22 }: { size?: number }) {
  return <Loader2 size={size} className="bl-spin" />
}

export function Btn({
  children,
  onClick,
  primary = false,
  ghost = false,
  small = false,
  disabled = false,
  danger = false,
  title,
  type = 'button',
}: {
  children: ReactNode
  onClick?: () => void
  primary?: boolean
  ghost?: boolean
  small?: boolean
  disabled?: boolean
  danger?: boolean
  title?: string
  type?: 'button' | 'submit'
}) {
  const cls = ['bl-btn', primary ? 'bl-btn--pri' : '', ghost ? 'bl-btn--ghost' : '', small ? 'bl-btn--sm' : '', danger ? 'bl-btn--danger' : '']
    .filter(Boolean).join(' ')
  return (
    <button type={type} className={cls} onClick={onClick} disabled={disabled} title={title}>
      {children}
    </button>
  )
}

export function Section({
  title,
  count,
  actions,
  children,
  id,
}: {
  title: ReactNode
  count?: ReactNode
  actions?: ReactNode
  children: ReactNode
  id?: string
}) {
  return (
    <section id={id}>
      <div className="bl-sec">
        <h2 className="bl-sec__t">
          <span>{title}</span>
          {count !== undefined && count !== null && <em className="bl-sec__cnt">{count}</em>}
        </h2>
        {actions && <div className="bl-sec__acts">{actions}</div>}
      </div>
      {children}
    </section>
  )
}

/**
 * 播放指示条。音效开着且链路接通时用分析器给的真实频谱驱动，
 * 否则回退到原来的 CSS 动画，保证关掉音效时观感不变。
 */
export function Equalizer({ active }: { active: boolean }) {
  const levels = useSpectrum(active)
  const trio = levels ? foldSpectrum(levels) : null
  return (
    <span className={`bl-eq ${active && !trio ? 'bl-eq--on' : ''}`} aria-hidden="true">
      {trio ? (
        trio.map((level, index) => (
          <i key={index} style={{ height: `${4 + Math.round(level * 9)}px` }} />
        ))
      ) : (
        <><i /><i /><i /></>
      )}
    </span>
  )
}

/** 播放页的大频谱条：只走真实数据，没有分析器时整体隐藏 */
export function Spectrum() {
  const levels = useSpectrum(true)
  if (!levels) return null
  return (
    <div className="bl-spec" aria-hidden="true">
      {levels.map((level, index) => (
        <i key={index} style={{ height: `${3 + Math.round(level * 17)}px` }} />
      ))}
    </div>
  )
}

/** 32 条柱子压成低/中/高三组，给列表里的小指示用 */
function foldSpectrum(levels: number[]) {
  const size = levels.length
  const ranges: Array<[number, number]> = [
    [0, Math.ceil(size * 0.34)],
    [Math.ceil(size * 0.34), Math.ceil(size * 0.72)],
    [Math.ceil(size * 0.72), size],
  ]
  return ranges.map(([from, to]) => {
    let top = 0
    for (let i = from; i < Math.max(to, from + 1) && i < size; i++) {
      if (levels[i] > top) top = levels[i]
    }
    return top
  })
}

function useSpectrum(active: boolean) {
  const [levels, setLevels] = useState<number[] | null>(null)
  useEffect(() => {
    if (!active) {
      setLevels(null)
      return
    }
    setLevels(null)
    return subscribeSpectrum(setLevels)
  }, [active])
  return levels
}

export function Cover({
  src,
  alt = '',
  shape = '169',
  duration,
  plays,
  plain = false,
  children,
}: {
  src?: string
  alt?: string
  shape?: '169' | 'sq' | 'sm' | 'md' | 'wide'
  duration?: number
  plays?: number
  plain?: boolean
  children?: ReactNode
}) {
  const cls = ['bl-cv', shape === '169' ? 'bl-cv--169' : '', shape === 'sq' ? 'bl-cv--sq' : '', shape === 'sm' ? 'bl-cv--sm' : '', shape === 'md' ? 'bl-cv--md' : '', plain ? 'bl-cv--plain' : '']
    .filter(Boolean).join(' ')
  return (
    <div className={cls}>
      {src ? <img src={src} alt={alt} loading="lazy" /> : <Music size={20} className="bl-cv__fallback" />}
      {plays !== undefined && plays > 0 && (
        <span className="bl-cv__plays"><Play size={10} fill="currentColor" />{formatCount(plays)}</span>
      )}
      {duration !== undefined && duration > 0 && <span className="bl-cv__dur">{formatDuration(duration)}</span>}
      {children}
    </div>
  )
}

export function TrackRow({
  track,
  index,
  current = false,
  playing = false,
  subtitle,
  onPlay,
  onMore,
  selecting = false,
  selected = false,
  selectDisabled = false,
  showCover = true,
  compact = true,
}: {
  track: Track
  index?: number
  current?: boolean
  playing?: boolean
  subtitle?: ReactNode
  onPlay: () => void
  onMore?: () => void
  selecting?: boolean
  selected?: boolean
  selectDisabled?: boolean
  showCover?: boolean
  /** 紧凑行：小方封面 + 单行标题，列表用默认值即可；需要大图（如视频流）时传 false */
  compact?: boolean
}) {
  return (
    <div
      className={`bl-row ${compact ? 'bl-row--compact' : ''}`}
      role="button"
      tabIndex={0}
      onClick={selectDisabled ? undefined : onPlay}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          if (!selectDisabled) onPlay()
        }
      }}
    >
      {selecting ? (
        <span className={`bl-ck ${selected ? 'bl-ck--on' : ''} ${selectDisabled ? 'bl-ck--disabled' : ''}`}>
          {selected && <CheckMark />}
        </span>
      ) : index !== undefined ? (
        <span className={`bl-row__rk ${index <= 3 ? 'bl-row__rk--top' : ''}`}>{index}</span>
      ) : null}

      {showCover && (
        <Cover
          src={track.coverUrl}
          shape={compact ? 'sm' : '169'}
          duration={track.duration}
          plays={compact ? undefined : track.playCount}
        />
      )}

      <div className="bl-row__main">
        <div className={`bl-row__tt ${current ? 'bl-row__tt--cur' : ''}`}>{track.title}</div>
        <div className="bl-row__mt">
          <span>{subtitle ?? track.artist}</span>
        </div>
      </div>

      {current && <Equalizer active={playing} />}

      {onMore && (
        <button
          type="button"
          className="bl-more"
          aria-label="更多操作"
          onClick={(event) => { event.stopPropagation(); onMore() }}
        >
          <MoreHorizontal size={18} />
        </button>
      )}
    </div>
  )
}

function CheckMark() {
  return (
    <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  )
}

export function RowSkeleton({ rows = 8 }: { rows?: number }) {
  const widths = [72, 56, 64, 48]
  return (
    <div className="bl-skel" aria-hidden="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div className="bl-skel__row" key={index}>
          <div className="skeleton bl-skel__thumb" />
          <div className="bl-skel__lines">
            <div className="skeleton bl-skel__t" style={{ width: `${widths[index % widths.length]}%` }} />
            <div className="skeleton bl-skel__m" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function FeedSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="bl-skel bl-skel--feed" aria-hidden="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div className="bl-skel__feed" key={index}>
          <div className="skeleton bl-skel__cover" />
          <div className="bl-skel__lines">
            <div className="skeleton bl-skel__t" style={{ width: index % 2 ? '84%' : '96%' }} />
            <div className="skeleton bl-skel__t" style={{ width: index % 2 ? '52%' : '38%' }} />
            <div className="skeleton bl-skel__meta" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function FolderSkeleton({ rows = 6 }: { rows?: number }) {
  const widths = [64, 78, 54, 70]
  return (
    <div className="bl-skel bl-skel--folder" aria-hidden="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div className="bl-skel__folder" key={index}>
          <div className="skeleton bl-skel__fic" />
          <div className="bl-skel__lines">
            <div className="skeleton bl-skel__t" style={{ width: `${widths[index % widths.length]}%` }} />
            <div className="skeleton bl-skel__m" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** 评论区骨架：圆形头像 + 昵称行 + 正文两行，对齐 MeiloX shimmer 列表 */
export function CommentSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="bl-skel bl-skel--cmt" aria-hidden="true">
      {Array.from({ length: rows }).map((_, index) => (
        <div className="bl-skel__cmt" key={index}>
          <div className="skeleton bl-skel__av" />
          <div className="bl-skel__lines">
            <div className="skeleton bl-skel__t" style={{ width: index % 2 ? '38%' : '46%' }} />
            <div className="skeleton bl-skel__t" style={{ width: '96%' }} />
            <div className="skeleton bl-skel__t" style={{ width: index % 2 ? '58%' : '72%' }} />
          </div>
        </div>
      ))}
    </div>
  )
}

export function Empty({
  icon,
  title,
  desc,
  action,
}: {
  icon?: ReactNode
  title: string
  desc?: string
  action?: ReactNode
}) {
  return (
    <div className="bl-empty">
      <div className="bl-empty__ic">{icon || <Music size={22} />}</div>
      <h3>{title}</h3>
      {desc && <p>{desc}</p>}
      {action && <div className="bl-empty__action">{action}</div>}
    </div>
  )
}

export function SubTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div className="bl-tabs" role="tablist">
      {tabs.map(tab => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={value === tab.value}
          className={value === tab.value ? 'is-on' : ''}
          onClick={() => onChange(tab.value)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  )
}

export function Range({
  value,
  max,
  min = 0,
  onChange,
  light = false,
  label,
}: {
  value: number
  max: number
  min?: number
  onChange: (value: number) => void
  light?: boolean
  label: string
}) {
  const span = max - min
  const percent = span > 0 ? Math.min(100, Math.max(0, ((value - min) / span) * 100)) : 0
  return (
    <input
      type="range"
      className={`bl-range ${light ? 'bl-range--light' : ''}`}
      style={{ '--p': `${percent}%` } as CSSProperties}
      min={min}
      max={max > min ? max : min + 1}
      step={1}
      value={Math.min(Math.max(value, min), max || min + 1)}
      aria-label={label}
      disabled={max <= 0}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  )
}

export function Sheet({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
}: {
  open: boolean
  title: ReactNode
  subtitle?: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  // Android 返回键先关弹层，而不是直接退到后台
  useBackHandler(onClose, open)

  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          <motion.button
            key="mask"
            type="button"
            className="bl-mask"
            aria-label="关闭"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onClose}
          />
          <motion.section
            key="sheet"
            className="bl-sheet"
            role="dialog"
            aria-modal="true"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 38 }}
          >
            <div className="bl-sheet__head">
              <h3>{title}</h3>
              {subtitle && <small>{subtitle}</small>}
              <button type="button" className="bl-sheet__x" onClick={onClose} aria-label="关闭">
                <X size={18} />
              </button>
            </div>
            <div className="bl-sheet__body">{children}</div>
            {footer && <div className="bl-sheet__foot">{footer}</div>}
          </motion.section>
        </>
      )}
    </AnimatePresence>,
    document.body,
  )
}

export function Accordion({
  title,
  icon,
  open,
  onToggle,
  children,
}: {
  title: string
  icon: ReactNode
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  return (
    <section className={`bl-grp ${open ? 'is-open' : ''}`}>
      <button type="button" className="bl-grp__h" onClick={onToggle} aria-expanded={open}>
        <span className="bl-grp__ic">{icon}</span>
        <span className="bl-grp__t">{title}</span>
        <ChevronDown size={18} className="bl-grp__chev" />
      </button>
      {open && <div className="bl-grp__b">{children}</div>}
    </section>
  )
}
