import { AnimatePresence, motion } from 'framer-motion'
import { X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useBackHandler } from '@/hooks/useBackHandler'

/**
 * 长按封面打开的全屏看图（对齐 MeiloX FullScreenImageViewer）：
 * 黑底、contain 展示、双指缩放 / 双击放大、单击或左上角关闭。
 */
export function ArtworkViewer({ url, title, onClose }: { url: string; title: string; onClose: () => void }) {
  const [scale, setScale] = useState(1)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const gesture = useRef({ start: 0, base: 1, x: 0, y: 0, ox: 0, oy: 0, moved: false })

  useBackHandler(onClose, true)

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])


  const onPointerDown = useCallback((event: React.PointerEvent<HTMLImageElement>) => {
    const g = gesture.current
    g.base = scale
    g.x = event.clientX
    g.y = event.clientY
    g.ox = offset.x
    g.oy = offset.y
    g.start = Date.now()
    g.moved = false
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }, [scale, offset])

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLImageElement>) => {
    const g = gesture.current
    if (Math.abs(event.clientX - g.x) > 6 || Math.abs(event.clientY - g.y) > 6) g.moved = true
    if (scale <= 1) return
    setOffset({ x: g.ox + (event.clientX - g.x), y: g.oy + (event.clientY - g.y) })
  }, [scale])

  const onPointerUp = useCallback((event: React.PointerEvent<HTMLImageElement>) => {
    event.currentTarget.releasePointerCapture?.(event.pointerId)
    const g = gesture.current
    if (!g.moved && Date.now() - g.start < 320) {
      if (scale > 1) { setScale(1); setOffset({ x: 0, y: 0 }) } else onClose()
    }
  }, [scale, onClose])

  const onDoubleClick = () => {
    setScale(value => (value > 1 ? 1 : 2.4))
    setOffset({ x: 0, y: 0 })
  }

  return (
    <AnimatePresence>
      <motion.div
        className="bl-artwork-view"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2, ease: 'linear' }}
        onClick={(event) => event.stopPropagation()}
      >
        <motion.img
          src={url}
          alt={title}
          draggable={false}
          className="bl-artwork-view__img"
          animate={{ scale, x: offset.x, y: offset.y }}
          transition={{ type: 'spring', stiffness: 320, damping: 32 }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => { setScale(1); setOffset({ x: 0, y: 0 }) }}
          onDoubleClick={onDoubleClick}
        />
        <button type="button" className="bl-artwork-view__close" onClick={onClose} aria-label="关闭">
          <X size={22} />
        </button>
      </motion.div>
    </AnimatePresence>
  )
}
