import { Capacitor, CapacitorHttp } from '@capacitor/core'

export class BiliRequestError extends Error {
  constructor(message: string, public status?: number) {
    super(message)
    this.name = 'BiliRequestError'
  }
}

const retryableStatus = new Set([408, 412, 429, 500, 502, 503, 504])
const retryableCode = new Set([-352, -412, -509])

/**
 * 登录 Cookie 缓存。
 *
 * 原生侧 CookieManager 冷启动早期可能读不到磁盘 cookie（首个 nav 会被判成未登录），
 * 所以由 MediaBridge 从「CookieManager + SharedPreferences 持久层」合并出一份，
 * 显式放进请求头。缓存几秒即可，登录/退出时直接失效。
 */
const COOKIE_TTL = 5000
let cookieCache: { value: string; at: number } | null = null

export function invalidateBiliCookie() {
  cookieCache = null
}

async function nativeBiliCookie(): Promise<string> {
  const now = Date.now()
  if (cookieCache && now - cookieCache.at < COOKIE_TTL) return cookieCache.value
  let value = ''
  try {
    const bridge = (window as any).Capacitor?.Plugins?.MediaBridge
    const result = await bridge?.getBiliCookie?.()
    value = typeof result?.cookie === 'string' ? result.cookie : ''
  } catch {
    value = ''
  }
  cookieCache = { value, at: now }
  return value
}

/** API JSON 使用原生 HTTP；音频流仍走 WebView 的 Range 代理。签名 URL 不再编码。 */
export async function requestBiliJson(url: string, referer = 'https://www.bilibili.com'): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    let status: number
    let body: unknown
    try {
      if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
        const cookie = await nativeBiliCookie()
        const response = await CapacitorHttp.get({
          url,
          headers: {
            Referer: referer,
            Origin: new URL(referer).origin,
            'User-Agent': navigator.userAgent,
            ...(cookie ? { Cookie: cookie } : {}),
          },
          responseType: 'text',
          shouldEncodeUrlParams: false,
          connectTimeout: 12000,
          readTimeout: 20000,
        })
        status = response.status
        body = response.data
      } else {
        const controller = new AbortController()
        const timeout = setTimeout(() => controller.abort(), 20000)
        try {
          const response = await fetch(url, { credentials: 'include', headers: { Referer: referer }, signal: controller.signal })
          status = response.status
          body = await response.text()
        } finally {
          clearTimeout(timeout)
        }
      }
    } catch {
      if (attempt === 0) { await retryDelay(); continue }
      throw new BiliRequestError('无法连接 B 站，请检查网络后重试')
    }

    if (status < 200 || status >= 300) {
      if (attempt === 0 && retryableStatus.has(status)) { await retryDelay(); continue }
      throw new BiliRequestError(status === 412 || status === 429
        ? `B 站暂时拒绝了请求（HTTP ${status}），请稍后重试`
        : `B 站请求失败（HTTP ${status}），请稍后重试`, status)
    }

    let data: any
    try {
      data = typeof body === 'string' ? JSON.parse(body) : body
      if (!data || typeof data !== 'object' || typeof data.code !== 'number') throw new Error('Invalid envelope')
    } catch {
      if (attempt === 0) { await retryDelay(); continue }
      throw new BiliRequestError('B 站返回了非预期内容，请稍后重试', status)
    }
    if (attempt === 0 && retryableCode.has(data.code)) { await retryDelay(); continue }
    return data
  }
}

function retryDelay() {
  return new Promise(resolve => setTimeout(resolve, 600))
}
