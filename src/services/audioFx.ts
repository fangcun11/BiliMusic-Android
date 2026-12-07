/**
 * 音效链路：<audio>/<video> → MediaElementSource → 10 段均衡器 → 音量增强 → 限幅器 → 分析器 → 输出
 *
 * 两个硬约束决定了这里的写法：
 * 1. 一个媒体元素只能创建一次 MediaElementSource，且创建后无法撤销。所以链路一旦接上，
 *    这个元素的声音就永久经过 Web Audio，关闭音效也只能做到「各段增益归零」的直通。
 * 2. 跨域音源如果没有带 crossOrigin="anonymous"，Web Audio 拿到的是静音。
 *    因此只在开启音效时给远端音源加 crossOrigin，未开启时完全保持原来的 <audio> 直出。
 *
 * 分析器挂在链路末端只取数、不改声，用来驱动播放页/队列里的真实频谱。
 */

/** 10 段均衡器的中心频率（Hz） */
export const EQ_BANDS = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const

/** 单段增益范围（±dB） */
export const EQ_GAIN_RANGE = 12

/** 音量增强上限（dB）。再高就只能靠限幅器硬压，非常容易糊。 */
export const BOOST_RANGE = 10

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
let boostGain: GainNode | null = null
let limiter: DynamicsCompressorNode | null = null
let analyser: AnalyserNode | null = null
const sources = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>()
let enabledState = false
let gainsState: number[] = flatGains()
let boostState = 0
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
  buildTail(ctx)
  if (boostGain) filters[filters.length - 1].connect(boostGain)
  // 上下文是在增益设置之后才创建的，这里必须把已保存的增益补上，否则均衡器初始为全 0
  applyGains()
  return ctx
}

/** 均衡器之后的三级：音量增强 → 限幅器 → 分析器 → destination */
function buildTail(audioCtx: AudioContext) {
  boostGain = audioCtx.createGain()
  boostGain.gain.value = 1
  // knee=0 + ratio=20 近似硬限幅，阈值压在 -3dB，避免增强之后削波发刺
  limiter = audioCtx.createDynamicsCompressor()
  limiter.threshold.value = -3
  limiter.knee.value = 0
  limiter.ratio.value = 20
  limiter.attack.value = 0.002
  limiter.release.value = 0.15
  analyser = audioCtx.createAnalyser()
  analyser.fftSize = 1024
  analyser.smoothingTimeConstant = 0.8
  boostGain.connect(limiter)
  limiter.connect(analyser)
  analyser.connect(audioCtx.destination)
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
    ensureSpectrumLoop()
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
  if (enabled) ensureSpectrumLoop()
  else stopSpectrumLoop(true)
  exposeDebug()
}

export function setGains(gains: number[]) {
  gainsState = gains.slice(0, EQ_BANDS.length)
  while (gainsState.length < EQ_BANDS.length) gainsState.push(0)
  applyGains()
}

/** 音量增强，单位 dB；0 表示不增强。 */
export function setBoost(db: number) {
  const value = Number.isFinite(db) ? db : 0
  boostState = Math.min(BOOST_RANGE, Math.max(0, value))
  applyGains()
}

function applyGains() {
  if (!ctx) return
  filters.forEach((filter, index) => {
    filter.gain.value = enabledState ? (gainsState[index] || 0) : 0
  })
  if (boostGain) {
    boostGain.gain.value = enabledState && boostState > 0 ? Math.pow(10, boostState / 20) : 1
    // 限幅器只在真的有增强时才介入：未增强时阈值设 0，信号在 0dBFS 以内就不会被压，
    // 保证「没开增强」的播放和原来完全一致；增强时阈值压到 -6dB，留够峰值余量。
    if (limiter) limiter.threshold.value = enabledState && boostState > 0 ? -6 : 0
  }
  exposeDebug()
}

/** 后台 WebView 可能把 AudioContext 挂起，播放期间需要不断把它唤回运行态。 */
export function resume() {
  if (!ctx || ctx.state === 'running') return
  ctx.resume().catch(() => {})
}

export const fxState = () => ctx?.state ?? 'none'

/* ---------------------------------- 频谱 ---------------------------------- */

export type SpectrumListener = (levels: number[] | null) => void

/** 频谱柱数量：播放页大条和列表小柱都从这里取数 */
export const SPECTRUM_BARS = 32
const SPECTRUM_MIN_HZ = 40
const SPECTRUM_MAX_HZ = 12000

const spectrumListeners = new Set<SpectrumListener>()
let freqBytes: Uint8Array | null = null
let rafId = 0
let lastFrame = 0
let smoothed: number[] = new Array(SPECTRUM_BARS).fill(0)

/**
 * 订阅频谱数据。没有分析器（音效关闭 / 上下文未建）时立刻回调 null，
 * 调用方据此回退到原来的 CSS 跳动动画。
 */
export function subscribeSpectrum(listener: SpectrumListener) {
  spectrumListeners.add(listener)
  if (analyser && ctx) ensureSpectrumLoop()
  else listener(null)
  return () => {
    spectrumListeners.delete(listener)
    if (!spectrumListeners.size) stopSpectrumLoop(false)
  }
}

function ensureSpectrumLoop() {
  if (rafId || !spectrumListeners.size) return
  if (!analyser || !ctx) return
  rafId = requestAnimationFrame(tickSpectrum)
}

function stopSpectrumLoop(emitNull: boolean) {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }
  lastFrame = 0
  smoothed = new Array(SPECTRUM_BARS).fill(0)
  if (emitNull) spectrumListeners.forEach((listener) => listener(null))
}

function tickSpectrum(timestamp: number) {
  rafId = 0
  if (!spectrumListeners.size) return
  if (!analyser || !ctx) {
    stopSpectrumLoop(true)
    return
  }
  // 约 25fps，够顺滑又不至于每帧都触发 React 更新
  if (lastFrame && timestamp - lastFrame < 40) {
    rafId = requestAnimationFrame(tickSpectrum)
    return
  }
  lastFrame = timestamp
  if (ctx.state !== 'running') {
    rafId = requestAnimationFrame(tickSpectrum)
    return
  }
  if (!freqBytes || freqBytes.length !== analyser.frequencyBinCount) {
    freqBytes = new Uint8Array(analyser.frequencyBinCount)
  }
  const data = freqBytes
  analyser.getByteFrequencyData(data)
  const binHz = ctx.sampleRate / analyser.fftSize
  const ratio = SPECTRUM_MAX_HZ / SPECTRUM_MIN_HZ
  const out = new Array(SPECTRUM_BARS)
  for (let bar = 0; bar < SPECTRUM_BARS; bar++) {
    // 对数分布：低频段柱子更细，符合人耳听感
    const low = SPECTRUM_MIN_HZ * Math.pow(ratio, bar / SPECTRUM_BARS)
    const high = SPECTRUM_MIN_HZ * Math.pow(ratio, (bar + 1) / SPECTRUM_BARS)
    const from = Math.max(1, Math.floor(low / binHz))
    const to = Math.min(data.length - 1, Math.ceil(high / binHz))
    let sum = 0
    let count = 0
    for (let i = from; i <= to; i++) {
      sum += data[i]
      count += 1
    }
    const avg = count ? sum / count : 0
    // 字节值 0~255 对应 -100~0dB。线性映射会让音乐的低频段长期顶格（看着像一堵墙），
    // 这里用指数压缩动态范围，再按对数频率轴给高频一点补偿，观感更接近电平表。
    const raw = avg / 255
    const tilt = 0.7 + 0.95 * (bar / (SPECTRUM_BARS - 1))
    // 再减掉一段固定底噪，否则音乐各段都在 0.55 以上，32 根柱子看起来像一堵墙
    const shaped = Math.pow(raw, 1.7) * tilt
    const target = Math.min(1, Math.max(0, (shaped - 0.26) / 0.74))
    const prev = smoothed[bar] ?? 0
    // 起音快、回落慢，观感更接近真实的电平表
    out[bar] = target > prev ? prev + (target - prev) * 0.5 : prev + (target - prev) * 0.18
    smoothed[bar] = out[bar]
  }
  spectrumListeners.forEach((listener) => listener(out))
  rafId = requestAnimationFrame(tickSpectrum)
}

function exposeDebug() {
  if (!(window as unknown as { Capacitor?: { DEBUG?: boolean } }).Capacitor?.DEBUG) return
  ;(window as unknown as { __bilimusicFx?: unknown }).__bilimusicFx = () => ({
    supported: fxSupported(),
    state: ctx?.state ?? 'none',
    enabled: enabledState,
    attached: attachedCount,
    gains: filters.map(filter => filter.gain.value),
    boostDb: boostState,
    boost: boostGain?.gain.value ?? 1,
    limiter: limiter ? { threshold: limiter.threshold.value, ratio: limiter.ratio.value } : null,
    spectrum: analyser ? smoothed.map(value => Number(value.toFixed(2))) : null,
    // 分析器在限幅器之后，这里读到的是真正送去扬声器的电平和峰值
    rms: analyser ? measureLevel(analyser).rms : null,
    peak: analyser ? measureLevel(analyser).peak : null,
  })
}

let levelBuf: Float32Array | null = null

/** 读一次链路末端的电平（RMS 与峰值），只用于调试观察 */
function measureLevel(node: AnalyserNode) {
  if (!levelBuf || levelBuf.length !== node.fftSize) levelBuf = new Float32Array(node.fftSize)
  node.getFloatTimeDomainData(levelBuf)
  let sum = 0
  let peak = 0
  for (let i = 0; i < levelBuf.length; i++) {
    const sample = levelBuf[i]
    sum += sample * sample
    const abs = Math.abs(sample)
    if (abs > peak) peak = abs
  }
  return {
    rms: Number(Math.sqrt(sum / levelBuf.length).toFixed(4)),
    peak: Number(peak.toFixed(3)),
  }
}
