/**
 * SF Symbols 观感的星形（Apple Music 收藏键）：
 * 24pt、五角圆头，未收藏为 1.8 描边，收藏后实心。
 */
export function SfStar({ filled, size = 24 }: { filled?: boolean; size?: number }) {
  const d = 'M12 1 L14.7 8.28 L22.46 8.6 L16.37 13.42 L18.47 20.9 L12 16.6 L5.53 20.9 L7.63 13.42 L1.54 8.6 L9.3 8.28 Z'
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden style={{ display: 'block', overflow: 'visible' }}>
      <path
        d={d}
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth={filled ? 2.4 : 1.8}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  )
}
