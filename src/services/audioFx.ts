/**
 * 音效链路：<audio>/<video> → MediaElementSource → 10 段均衡器 → 输出
 *
 * 两个硬约束决定了这里的写法：
 * 1. 一个媒体元素只能创建一次 MediaElementSource，且创建后无法撤销。所以链路一旦接上，
 *    这个元素的声音就永久经过 Web Audio，关闭音效也只能做到「各段增益归零」的直通。
 * 2. 跨域音源如果没有带 crossOrigin="anonymous"，Web Audio 拿到的是静音。
 *    因此只在开启音效时给远端音源加 crossOrigin，未开启时完全保持原来的 <audio> 直出。
 */

/** 10 段均衡器的中心频率（Hz） */
export const EQ_BANDS = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const

/** 单段增益范围（±dB） */
export const EQ_GAIN_RANGE = 12

/** 常用预设。幅度刻意做得保守，手机外放上过大的增益只会听起来发糊。 */
export const EQ_PRESETS: Record<string, { label: string; gains: number[] }> = {
  flat: { label: '默认', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  pop: { label: '流行', gains: [1, 2, 3, 3, 1, 0, -1, 0, 1, 1] },
  rock: { label: '摇滚', gains: [3, 3, 2, 0, -1, 0, 1, 2, 3, 3] },
  jazz: { label: '爵士', gains: [2, 2, 1, 0, 0, 0, 1, 2, 2, 2] },
  classical: { label: '古典', gains: [0, 0, 0, 1, 1, 0, 1, 2, 2, 3] },
  vocal: { label: '人声', gains: [-2, -1, 0, 2, 3, 3, 2, 1, 0, -1] },
  bass: { label: '低音增强', gains: [5, 4, 3, 1, 0, 0, 0, 0, 0, 0] },
}

export const flatGains = () => new Array(EQ_BANDS.length).fill(0) as number[]

let ctx: AudioContext | null = null
let filters: BiquadFilterNode[] = []
const sources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>()
let enabledState = false
let gainsState: number[] = flatGains()
// 调试构建里暴露真实链路状态，便于真机排查「是否接上、上下文是否在跑」
let attachedCount = 0

function context(): AudioContext | null {
  if (ctx && ctx.state !== 'closed') return ctx
  const Ctor = (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
  if (!Ctor) return null
  try {
    ctx = new Ctor()
  } catch {
    return null
  }
  filters = EQ_BANDS.map((frequency) => {
    const filter = ctx!.createBiquadFilter()
    filter.type = 'peaking'
    filter.frequency.value = frequency
    // Q=1 时相邻频段有轻微重叠，听感上比完全独立更自然
    filter.Q.value = 1
    filter.gain.value = 0
    return filter
  })
  for (let i = 0; i < filters.length - 1; i++) filters[i].connect(filters[i + 1])
  filters[filters.length - 1].connect(ctx.destination)
  // 上下文是在增益设置之后才创建的，这里必须把已保存的增益补上，否则均衡器初始为全 0
  applyGains()
  return ctx
}

export const fxSupported = () =>
  Boolean(window.AudioContext || (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext)

export const fxAttached = (media: HTMLMediaElement) => sources.has(media)

/** 把媒体元素接入音效链路；重复调用同一元素直接返回。 */
export function attachMedia(media: HTMLMediaElement): boolean {
  if (sources.has(media)) return true
  const audioCtx = context()
  if (!audioCtx) return false
  try {
    const source = audioCtx.createMediaElementSource(media)
    source.connect(filters[0])
    sources.set(media, source)
    attachedCount += 1
    applyGains()
    exposeDebug()
    return true
  } catch (error) {
    console.warn('[BiliMusic audio fx] attach failed', error)
    return false
  }
}

/** 只有开启了音效、且音源可跨域时才需要 CORS，否则一律保持原样。 */
export function needsCors(url: string) {
  return /^https?:/i.test(url) && !url.startsWith('https://localhost/') && !url.startsWith('http://localhost/')
}

export function setEnabled(enabled: boolean) {
  enabledState = enabled
  applyGains()
}

export function setGains(gains: number[]) {
  gainsState = gains.slice(0, EQ_BANDS.length)
  while (gainsState.length < EQ_BANDS.length) gainsState.push(0)
  applyGains()
}

function applyGains() {
  if (!ctx) return
  filters.forEach((filter, index) => {
    filter.gain.value = enabledState ? (gainsState[index] || 0) : 0
  })
  exposeDebug()
}

/** 后台 WebView 可能把 AudioContext 挂起，播放期间需要不断把它唤回运行态。 */
export function resume() {
  if (!ctx || ctx.state === 'running') return
  ctx.resume().catch(() => {})
}

export const fxState = () => ctx?.state ?? 'none'

function exposeDebug() {
  if (!(window as unknown as { Capacitor?: { DEBUG?: boolean } }).Capacitor?.DEBUG) return
  ;(window as unknown as { __bilimusicFx?: unknown }).__bilimusicFx = () => ({
    supported: fxSupported(),
    state: ctx?.state ?? 'none',
    enabled: enabledState,
    attached: attachedCount,
    gains: filters.map(filter => filter.gain.value),
  })
}
