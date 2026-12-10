import { animate, motion, useMotionValue, useTransform, type MotionValue } from 'framer-motion'
import { useEffect, useRef } from 'react'

/**
 * 播放/暂停与上一首/下一首的字形，尺寸与动效逐项对齐 MeiloX（SF Symbols 观感）：
 * - 静止：暂停两条 6×24 竖条、播放 20×24 圆角三角，命中框 64dp、字形 44dp
 * - 切换：整体先压到 0.3（60ms）再弹回（220ms），两套字形同时在场并交叉淡入
 * - 上一首/下一首：三枚三角的交换位移，采样自 MeiloX AppleMusicSkipMotion（520ms）
 */

// 采样：520ms 内 33 个等间隔帧，数值直接来自 AppleMusicSkipFrame 的贝塞尔解算
const E_POS = [-0.5, -0.4945, -0.46, -0.3673, -0.2651, -0.2149, -0.161, -0.1199, -0.0849, -0.0528, -0.0209, 0.0157, 0.0446, 0.0553, 0.0625, 0.0673, 0.069, 0.0675, 0.0639, 0.0593, 0.0545, 0.0482, 0.0405, 0.0322, 0.0244, 0.0179, 0.0135, 0.0101, 0.007, 0.0042, 0.002, 0.0005, 0]
const E_SCALE = [0, 0.0784, 0.1585, 0.2775, 0.398, 0.4547, 0.516, 0.5722, 0.6252, 0.678, 0.7341, 0.799, 0.86, 0.9068, 0.9517, 0.9862, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]
const E_ALPHA = [0, 0.2311, 0.3662, 0.5249, 0.6975, 0.7849, 0.834, 0.871, 0.9033, 0.9307, 0.9532, 0.9734, 0.9878, 0.9932, 0.9968, 0.9992, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]
const M_POS = [0, 0.0888, 0.1602, 0.2798, 0.419, 0.4833, 0.5512, 0.6117, 0.6676, 0.7226, 0.7803, 0.847, 0.9079, 0.9501, 0.9875, 1.0163, 1.031, 1.0363, 1.0402, 1.0425, 1.0429, 1.042, 1.04, 1.0373, 1.0341, 1.0308, 1.0275, 1.023, 1.0172, 1.0111, 1.0056, 1.0015, 1]
const M_SCALE = [1, 1, 0.9878, 0.9536, 0.9164, 0.9, 0.9, 0.8967, 0.8875, 0.8783, 0.8752, 0.883, 0.8962, 0.9089, 0.9238, 0.9385, 0.95, 0.9583, 0.9653, 0.9713, 0.9766, 0.9821, 0.9876, 0.9926, 0.9966, 0.9992, 1, 1, 1, 1, 1, 1, 1]
const M_ALPHA = Array(33).fill(1)
const X_POS = [1, 1.0494, 1.0989, 1.1854, 1.2844, 1.3288, 1.3591, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36, 1.36]
const X_SCALE = [1, 0.6861, 0.5311, 0.3627, 0.1945, 0.1175, 0.0039, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
const X_ALPHA = [1, 0.6753, 0.5016, 0.3309, 0.1883, 0.1333, 0.0047, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]

// 相邻三角的静止间距：MeiloX 里是 19.32/44 的尺寸比例
const REST_GAP = 19.32
const TRI = 'M-6.96 -12.36 L6.96 0 L-6.96 12.36 Z'

function sample(table: number[], t: number) {
  const x = Math.min(1, Math.max(0, t)) * (table.length - 1)
  const i = Math.min(table.length - 2, Math.floor(x))
  const f = x - i
  return table[i] + (table[i + 1] - table[i]) * f
}

function useTriangleFrame(travel: MotionValue<number>, pos: number[], scale: number[], alpha: number[]) {
  const phase = useTransform(travel, value => {
    const t = value % 1
    return t < 0 ? t + 1 : t
  })
  return {
    x: useTransform(phase, t => sample(pos, t) * REST_GAP),
    scale: useTransform(phase, t => sample(scale, t)),
    opacity: useTransform(phase, t => sample(alpha, t)),
  }
}

export function SkipGlyph({ forward, clickCount = 0 }: { forward?: boolean; clickCount?: number }) {
  const travel = useMotionValue(0)
  const applied = useRef(0)
  useEffect(() => {
    if (clickCount <= applied.current) return
    const from = applied.current
    applied.current = clickCount
    const remaining = clickCount - travel.get()
    animate(travel, travel.get() + remaining, {
      duration: (clickCount - from) * 0.52,
      ease: 'linear',
    })
  }, [clickCount, travel])

  const entering = useTriangleFrame(travel, E_POS, E_SCALE, E_ALPHA)
  const moving = useTriangleFrame(travel, M_POS, M_SCALE, M_ALPHA)
  const exiting = useTriangleFrame(travel, X_POS, X_SCALE, X_ALPHA)

  return (
    <svg
      width="44"
      height="44"
      viewBox="0 0 44 44"
      aria-hidden
      style={{ transform: forward ? 'none' : 'scaleX(-1)', display: 'block', overflow: 'visible' }}
    >
      <g transform="translate(22 22)">
        {[entering, moving, exiting].map((frame, index) => (
          <motion.path
            key={index}
            d={TRI}
            fill="currentColor"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
            style={{
              x: frame.x,
              scale: frame.scale,
              opacity: frame.opacity,
              transformBox: 'view-box',
              transformOrigin: '22px 22px',
            }}
          />
        ))}
      </g>
    </svg>
  )
}

export function PlayPauseGlyph({ playing }: { playing?: boolean }) {
  const scale = useMotionValue(1)
  const playAlpha = useMotionValue(playing ? 0 : 1)
  const pauseAlpha = useMotionValue(playing ? 1 : 0)
  const previous = useRef(Boolean(playing))

  useEffect(() => {
    if (previous.current === Boolean(playing)) return
    previous.current = Boolean(playing)
    // 先压到 0.3（60ms）再弹回（220ms），两个字形同时在场交叉淡入
    animate(scale, [1, 0.3, 1], { duration: 0.28, times: [0, 0.21, 1], ease: 'easeOut' })
    const incoming = playing ? pauseAlpha : playAlpha
    const outgoing = playing ? playAlpha : pauseAlpha
    animate(outgoing, 0, { duration: 0.08, ease: 'linear' })
    animate(incoming, [Math.max(0.5, incoming.get()), 1], { duration: 0.24, delay: 0.02, ease: 'linear' })
  }, [playing, scale, playAlpha, pauseAlpha])

  return (
    <motion.div style={{ scale, width: 44, height: 44, display: 'block', position: 'relative' }}>
      <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden style={{ display: 'block', position: 'absolute' }}>
        <motion.g style={{ opacity: playAlpha }}>
          <path
            d="M14.6 10.6 34.6 22 14.6 33.4Z"
            fill="currentColor"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
          />
        </motion.g>
      </svg>
      <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden style={{ display: 'block', position: 'absolute' }}>
        <motion.g style={{ opacity: pauseAlpha }}>
          <rect x="13.3" y="10" width="6" height="24" rx="1.8" fill="currentColor" />
          <rect x="24.7" y="10" width="6" height="24" rx="1.8" fill="currentColor" />
        </motion.g>
      </svg>
    </motion.div>
  )
}
