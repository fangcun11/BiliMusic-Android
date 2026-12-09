/**
 * biliMusic BiliBili API 服务层
 *
 * 已验证的 API 接口，通过浏览器 Cookie 认证访问 B 站接口
 */

import { requestBiliJson } from '@/utils/biliRequest'

const BILI_API = 'https://api.bilibili.com'

// B站图片地址统一转 https：http:// 的 hdslb 图在渲染进程会加载失败
// （大量 https 连接建立后同主机 cleartext 请求冲突），// 协议相对地址同样补全
export function toHttpsUrl(url: string): string {
  if (!url) return ''
  if (url.startsWith('//')) return `https:${url}`
  if (url.startsWith('http://')) return `https://${url.slice(7)}`
  return url
}

interface BiliFetchOptions {
  credentials?: RequestCredentials
  params?: Record<string, string | number>
}

async function biliFetch<T>(path: string, options: BiliFetchOptions = {}): Promise<T> {
  const { params } = options
  const url = new URL(`${BILI_API}${path}`)
  if (params) {
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, String(v)))
  }

  const data = await requestBiliJson(url.toString())
  if (data.code !== 0) {
    throw new BiliApiError(data.code, data.message, path)
  }
  return data.data as T
}

class BiliApiError extends Error {
  code: number
  path: string
  constructor(code: number, message: string, path: string) {
    super(`BiliBili API Error [${code}]: ${message} (${path})`)
    this.code = code
    this.path = path
  }
}

// ===== WBI 签名 =====
//
// B 站部分接口（搜索等）要求 WBI 签名：在请求参数中追加 wts + w_rid。
// w_rid = md5(按字典序排序的 query + mixinKey)。mixinKey 由 nav 接口返回的
// img_key/sub_key 经固定置换表重排得到。渲染进程无 node crypto，故内联 MD5。

// 纯 JS MD5（ASCII 输入，hex 输出）— 已对照 node crypto 校验
function md5(str: string): string {
  const rol = (x: number, c: number): number => (x << c) | (x >>> (32 - c))
  const add = (x: number, y: number): number => {
    const x4 = x & 0x40000000, y4 = y & 0x40000000, x8 = x & 0x80000000, y8 = y & 0x80000000
    const r = (x & 0x3fffffff) + (y & 0x3fffffff)
    if (x4 & y4) return r ^ 0x80000000 ^ x8 ^ y8
    if (x4 | y4) return (r & 0x40000000) ? (r ^ 0xc0000000 ^ x8 ^ y8) : (r ^ 0x40000000 ^ x8 ^ y8)
    return r ^ x8 ^ y8
  }
  const F = (x: number, y: number, z: number): number => (x & y) | (~x & z)
  const G = (x: number, y: number, z: number): number => (x & z) | (y & ~z)
  const H = (x: number, y: number, z: number): number => x ^ y ^ z
  const I = (x: number, y: number, z: number): number => y ^ (x | ~z)
  const FF = (a: number, b: number, c: number, d: number, x: number, s: number, t: number): number => add(rol(add(a, add(add(F(b, c, d), x), t)), s), b)
  const GG = (a: number, b: number, c: number, d: number, x: number, s: number, t: number): number => add(rol(add(a, add(add(G(b, c, d), x), t)), s), b)
  const HH = (a: number, b: number, c: number, d: number, x: number, s: number, t: number): number => add(rol(add(a, add(add(H(b, c, d), x), t)), s), b)
  const II = (a: number, b: number, c: number, d: number, x: number, s: number, t: number): number => add(rol(add(a, add(add(I(b, c, d), x), t)), s), b)
  const toWords = (s: string): number[] => {
    const len = s.length
    const nWords = (((len + 8 - ((len + 8) % 64)) / 64) + 1) * 16
    const w = new Array(nWords - 1).fill(0)
    let b = 0
    while (b < len) { w[(b - (b % 4)) / 4] |= (s.charCodeAt(b) & 0xff) << ((b % 4) * 8); b++ }
    w[(b - (b % 4)) / 4] |= 0x80 << ((b % 4) * 8)
    w[nWords - 2] = len << 3
    w[nWords - 1] = len >>> 29
    return w
  }
  const toHex = (n: number): string => {
    let s = ''
    for (let i = 0; i <= 3; i++) { const byte = (n >>> (i * 8)) & 255; s += ('0' + byte.toString(16)).slice(-2) }
    return s
  }
  const x = toWords(str)
  let a = 0x67452301, b = 0xefcdab89, c = 0x98badcfe, d = 0x10325476
  for (let k = 0; k < x.length; k += 16) {
    const AA = a, BB = b, CC = c, DD = d
    a = FF(a, b, c, d, x[k], 7, 0xd76aa478); d = FF(d, a, b, c, x[k + 1], 12, 0xe8c7b756); c = FF(c, d, a, b, x[k + 2], 17, 0x242070db); b = FF(b, c, d, a, x[k + 3], 22, 0xc1bdceee)
    a = FF(a, b, c, d, x[k + 4], 7, 0xf57c0faf); d = FF(d, a, b, c, x[k + 5], 12, 0x4787c62a); c = FF(c, d, a, b, x[k + 6], 17, 0xa8304613); b = FF(b, c, d, a, x[k + 7], 22, 0xfd469501)
    a = FF(a, b, c, d, x[k + 8], 7, 0x698098d8); d = FF(d, a, b, c, x[k + 9], 12, 0x8b44f7af); c = FF(c, d, a, b, x[k + 10], 17, 0xffff5bb1); b = FF(b, c, d, a, x[k + 11], 22, 0x895cd7be)
    a = FF(a, b, c, d, x[k + 12], 7, 0x6b901122); d = FF(d, a, b, c, x[k + 13], 12, 0xfd987193); c = FF(c, d, a, b, x[k + 14], 17, 0xa679438e); b = FF(b, c, d, a, x[k + 15], 22, 0x49b40821)
    a = GG(a, b, c, d, x[k + 1], 5, 0xf61e2562); d = GG(d, a, b, c, x[k + 6], 9, 0xc040b340); c = GG(c, d, a, b, x[k + 11], 14, 0x265e5a51); b = GG(b, c, d, a, x[k], 20, 0xe9b6c7aa)
    a = GG(a, b, c, d, x[k + 5], 5, 0xd62f105d); d = GG(d, a, b, c, x[k + 10], 9, 0x02441453); c = GG(c, d, a, b, x[k + 15], 14, 0xd8a1e681); b = GG(b, c, d, a, x[k + 4], 20, 0xe7d3fbc8)
    a = GG(a, b, c, d, x[k + 9], 5, 0x21e1cde6); d = GG(d, a, b, c, x[k + 14], 9, 0xc33707d6); c = GG(c, d, a, b, x[k + 3], 14, 0xf4d50d87); b = GG(b, c, d, a, x[k + 8], 20, 0x455a14ed)
    a = GG(a, b, c, d, x[k + 13], 5, 0xa9e3e905); d = GG(d, a, b, c, x[k + 2], 9, 0xfcefa3f8); c = GG(c, d, a, b, x[k + 7], 14, 0x676f02d9); b = GG(b, c, d, a, x[k + 12], 20, 0x8d2a4c8a)
    a = HH(a, b, c, d, x[k + 5], 4, 0xfffa3942); d = HH(d, a, b, c, x[k + 8], 11, 0x8771f681); c = HH(c, d, a, b, x[k + 11], 16, 0x6d9d6122); b = HH(b, c, d, a, x[k + 14], 23, 0xfde5380c)
    a = HH(a, b, c, d, x[k + 1], 4, 0xa4beea44); d = HH(d, a, b, c, x[k + 4], 11, 0x4bdecfa9); c = HH(c, d, a, b, x[k + 7], 16, 0xf6bb4b60); b = HH(b, c, d, a, x[k + 10], 23, 0xbebfbc70)
    a = HH(a, b, c, d, x[k + 13], 4, 0x289b7ec6); d = HH(d, a, b, c, x[k], 11, 0xeaa127fa); c = HH(c, d, a, b, x[k + 3], 16, 0xd4ef3085); b = HH(b, c, d, a, x[k + 6], 23, 0x04881d05)
    a = HH(a, b, c, d, x[k + 9], 4, 0xd9d4d039); d = HH(d, a, b, c, x[k + 12], 11, 0xe6db99e5); c = HH(c, d, a, b, x[k + 15], 16, 0x1fa27cf8); b = HH(b, c, d, a, x[k + 2], 23, 0xc4ac5665)
    a = II(a, b, c, d, x[k], 6, 0xf4292244); d = II(d, a, b, c, x[k + 7], 10, 0x432aff97); c = II(c, d, a, b, x[k + 14], 15, 0xab9423a7); b = II(b, c, d, a, x[k + 5], 21, 0xfc93a039)
    a = II(a, b, c, d, x[k + 12], 6, 0x655b59c3); d = II(d, a, b, c, x[k + 3], 10, 0x8f0ccc92); c = II(c, d, a, b, x[k + 10], 15, 0xffeff47d); b = II(b, c, d, a, x[k + 1], 21, 0x85845dd1)
    a = II(a, b, c, d, x[k + 8], 6, 0x6fa87e4f); d = II(d, a, b, c, x[k + 15], 10, 0xfe2ce6e0); c = II(c, d, a, b, x[k + 6], 15, 0xa3014314); b = II(b, c, d, a, x[k + 13], 21, 0x4e0811a1)
    a = II(a, b, c, d, x[k + 4], 6, 0xf7537e82); d = II(d, a, b, c, x[k + 11], 10, 0xbd3af235); c = II(c, d, a, b, x[k + 2], 15, 0x2ad7d2bb); b = II(b, c, d, a, x[k + 9], 21, 0xeb86d391)
    a = add(a, AA); b = add(b, BB); c = add(c, CC); d = add(d, DD)
  }
  return (toHex(a) + toHex(b) + toHex(c) + toHex(d)).toLowerCase()
}

// img_key + sub_key 的固定置换表
const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40, 61,
  26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11, 36,
  20, 34, 44, 52,
]

function getMixinKey(orig: string): string {
  return MIXIN_KEY_ENC_TAB.map((n) => orig[n]).join('').slice(0, 32)
}

let wbiKeysCache: { imgKey: string; subKey: string; ts: number } | null = null
let wbiKeysRequest: Promise<{ imgKey: string; subKey: string }> | null = null

// 从 nav 接口取 wbi img_key/sub_key（每日轮换，缓存 6 小时）
async function getWbiKeys(): Promise<{ imgKey: string; subKey: string }> {
  if (wbiKeysCache && Date.now() - wbiKeysCache.ts < 6 * 3600 * 1000) {
    return { imgKey: wbiKeysCache.imgKey, subKey: wbiKeysCache.subKey }
  }
  if (wbiKeysRequest) return wbiKeysRequest
  wbiKeysRequest = (async () => {
    // 未登录时 nav 的 code 为 -101，但仍可使用其 wbi_img。
    const json = await requestBiliJson(`${BILI_API}/x/web-interface/nav`)
    const imgUrl: string = json?.data?.wbi_img?.img_url || ''
    const subUrl: string = json?.data?.wbi_img?.sub_url || ''
    const imgKey = imgUrl.slice(imgUrl.lastIndexOf('/') + 1).split('.')[0]
    const subKey = subUrl.slice(subUrl.lastIndexOf('/') + 1).split('.')[0]
    if (!/^[a-f\d]{32}$/i.test(imgKey) || !/^[a-f\d]{32}$/i.test(subKey)) {
      throw new Error('暂时无法获取 B 站搜索签名，请稍后重试')
    }
    wbiKeysCache = { imgKey, subKey, ts: Date.now() }
    return { imgKey, subKey }
  })()
  try { return await wbiKeysRequest } finally { wbiKeysRequest = null }
}

// 对参数做 WBI 签名，返回拼好的 query 字符串（含 wts、w_rid）
async function encodeWbi(params: Record<string, string | number>): Promise<string> {
  const { imgKey, subKey } = await getWbiKeys()
  const mixinKey = getMixinKey(imgKey + subKey)
  const signParams: Record<string, string | number> = { ...params, wts: Math.round(Date.now() / 1000) }
  const query = Object.keys(signParams)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(String(signParams[k]).replace(/[!'()*]/g, ''))}`)
    .join('&')
  return `${query}&w_rid=${md5(query + mixinKey)}`
}

// ===== 用户信息 =====

export interface UserInfo {
  isLogin: boolean
  mid: number
  uname: string
  face: string
  vipType: number
  vipStatus: number
}

export async function getNavInfo(): Promise<UserInfo> {
  return biliFetch('/x/web-interface/nav')
}

// ===== 搜索 =====

export interface SearchResult {
  mid?: number
  bvid: string
  aid: number
  title: string
  author: string
  play: number
  video_review: number
  duration: string
  pubdate: number
  pic: string
  tag: string
  description: string
}

export interface SearchResponse {
  seid: string
  page: number
  pagesize: number
  numResults: number
  numPages: number
  result: SearchResult[]
}

export async function searchVideo(
  keyword: string,
  page = 1,
  pageSize = 20,
): Promise<SearchResponse> {
  // 搜索接口需 WBI 签名，且必须发送与签名完全一致的 query（不能经 URL 再编码）
  const query = await encodeWbi({
    search_type: 'video',
    keyword,
    page,
    page_size: pageSize,
  })
  const data = await requestBiliJson(`${BILI_API}/x/web-interface/wbi/search/type?${query}`)
  if (data.code !== 0) {
    throw new BiliApiError(data.code, data.message, '/x/web-interface/wbi/search/type')
  }
  return data.data as SearchResponse
}

// ===== 搜索 UP主 =====

export interface UserSearchResult {
  type: string
  mid: number
  uname: string
  usign: string
  fans: number
  videos: number
  upic: string
  level: number
  is_live: number
  official_verify?: { type: number; desc: string }
}

export interface UserSearchResponse {
  numResults: number
  numPages: number
  result: UserSearchResult[]
}

// 搜索 UP主：同一 WBI 搜索接口，search_type=bili_user
export async function searchUser(
  keyword: string,
  page = 1,
  pageSize = 20,
): Promise<UserSearchResponse> {
  const query = await encodeWbi({
    search_type: 'bili_user',
    keyword,
    page,
    page_size: pageSize,
  })
  const data = await requestBiliJson(`${BILI_API}/x/web-interface/wbi/search/type?${query}`)
  if (data.code !== 0) {
    throw new BiliApiError(data.code, data.message, '/x/web-interface/wbi/search/type')
  }
  return data.data as UserSearchResponse
}

// ===== UP主 投稿视频 =====

export interface SpaceVideo {
  bvid: string
  aid: number
  title: string
  pic: string
  length: string
  play: number
  created: number
  description: string
  author: string
}

export interface SpaceArcSearchData {
  list: { vlist: SpaceVideo[] }
  page: { pn: number; ps: number; count: number }
  source?: 'space' | 'search'
  hasMore?: boolean
}

const spaceVideoCache = new Map<string, { data: SpaceArcSearchData; expires: number }>()
const spaceVideoRequests = new Map<string, Promise<SpaceArcSearchData>>()
const spaceSearchFallback = new Map<number, number>()

// UP主 投稿列表：/x/space/wbi/arc/search 同样需 WBI 签名
// Android API 走原生传输，保留空间页 Referer 和原始 WBI 签名。
export async function getUserVideos(
  mid: number,
  page = 1,
  pageSize = 30,
  order: 'pubdate' | 'click' = 'pubdate',
  authorName?: string,
): Promise<SpaceArcSearchData> {
  const key = `${mid}:${page}:${pageSize}:${order}:${authorName || ''}`
  const cached = spaceVideoCache.get(key)
  if (cached && cached.expires > Date.now()) return cached.data
  const pending = spaceVideoRequests.get(key)
  if (pending) return pending
  const request = (async () => {
    const searchOwnUploads = async (): Promise<SpaceArcSearchData> => {
      const data = await searchVideo(authorName!, page, 20)
      const videos = (data.result || []).filter(video => Number(video.mid) === mid)
      return {
        list: { vlist: videos.map(video => ({
          bvid: video.bvid, aid: video.aid, title: video.title, pic: video.pic,
          length: video.duration, play: video.play, created: video.pubdate,
          description: video.description, author: video.author,
        })) },
        page: { pn: page, ps: 20, count: videos.length },
        source: 'search', hasMore: page < data.numPages,
      }
    }
    let result: SpaceArcSearchData
    if (authorName && (spaceSearchFallback.get(mid) || 0) > Date.now()) {
      result = await searchOwnUploads()
    } else {
      try {
        const query = await encodeWbi({ mid, pn: page, ps: pageSize, order, platform: 'web' })
        const data = await requestBiliJson(`${BILI_API}/x/space/wbi/arc/search?${query}`, `https://space.bilibili.com/${mid}/video`)
        if (data.code !== 0) throw new BiliApiError(data.code, data.message, '/x/space/wbi/arc/search')
        result = data.data as SpaceArcSearchData
      } catch (error) {
        const failure = error as { status?: number; code?: number }
        // 只对投稿接口的限流/风控回退，不把认证或权限失败伪装成成功。
        if (!authorName || page !== 1 || !([412, 429].includes(failure.status || 0) || [-352, -412, -509].includes(failure.code || 0))) throw error
        result = await searchOwnUploads()
        spaceSearchFallback.delete(mid)
        spaceSearchFallback.set(mid, Date.now() + 5 * 60 * 1000)
        if (spaceSearchFallback.size > 32) spaceSearchFallback.delete(spaceSearchFallback.keys().next().value!)
      }
    }
    // 返回主页或快速重入时复用已成功加载的分页，避免连续触发空间接口的请求限制。
    spaceVideoCache.delete(key)
    spaceVideoCache.set(key, { data: result, expires: Date.now() + 5 * 60 * 1000 })
    if (spaceVideoCache.size > 32) spaceVideoCache.delete(spaceVideoCache.keys().next().value!)
    return result
  })()
  spaceVideoRequests.set(key, request)
  try { return await request } finally { spaceVideoRequests.delete(key) }
}

// ===== 视频详情 =====

export interface VideoOwner {
  mid: number
  name: string
  face: string
}

export interface VideoStat {
  view: number
  danmaku: number
  like: number
  coin: number
  favorite: number
  share: number
}

export interface VideoPage {
  cid: number
  part: string
  duration: number
}

export interface VideoDetail {
  bvid: string
  aid: number
  title: string
  desc: string
  pic: string
  owner: VideoOwner
  stat: VideoStat
  duration: number
  cid: number
  videos: number
  pages: VideoPage[]
  pubdate: number
}

export async function getVideoDetail(bvid: string): Promise<VideoDetail> {
  return biliFetch('/x/web-interface/view', { params: { bvid } })
}

// ===== 评论 =====

export interface ReplyMember {
  mid: string
  uname: string
  avatar: string
}

export interface ReplyContent {
  message: string
}

export interface ReplyItem {
  rpid: number
  ctime: number
  like: number
  rcount: number
  member: ReplyMember
  content: ReplyContent
}

export interface ReplyPage {
  num: number
  size: number
  count: number
  acount: number
}

export interface ReplyResponse {
  page?: ReplyPage
  replies?: ReplyItem[] | null
}

export async function getVideoComments(
  oid: number,
  page = 1,
  pageSize = 20,
): Promise<ReplyResponse> {
  return biliFetch('/x/v2/reply', {
    params: {
      type: 1,
      oid,
      pn: page,
      ps: pageSize,
      sort: 2,
    },
  })
}

// ===== 音频流 =====

export interface AudioStream {
  id: number
  quality: number
  bandwidth: number
  mimeType: string
  codecid: number
  baseUrl: string
  backupUrl: string[]
}

export interface VideoStream {
  id: number
  quality: number
  bandwidth: number
  mimeType: string
  codecid: number
  baseUrl: string
  backupUrl: string[]
  width: number
  height: number
}

export interface DurlStream {
  order: number
  length: number
  size: number
  url: string
  backupUrl?: string[]
  backup_url?: string[]
}

export interface PlayUrlData {
  quality: number
  format: string
  timelength?: number // 当前 cid 的实际时长，单位毫秒；不是所有分 P 的总时长。
  /**
   * DASH 数据。请求 MP4 格式（fnval=1）时为 null。
   * audio 为 null 表示该视频没有独立音轨，此时杜比 / 无损音轨可能仍存在。
   */
  dash: {
    duration?: number
    audio: AudioStream[] | null
    video: VideoStream[]
    dolby?: { type?: number; audio: AudioStream[] | null } | null
    flac?: { display?: boolean; audio: AudioStream | null } | null
  } | null
  /** MP4 格式的音视频合一流；多段时按 order 拼接（老视频才有）。 */
  durl?: DurlStream[] | null
}

/**
 * DASH 请求标识位：16=DASH、64=HDR、128=4K、256=杜比音频、512=杜比视界、
 * 1024=8K、2048=AV1。取 4048 = 一次返回所有可用 DASH 流。
 * 用 16 会过滤掉杜比 / 无损音轨，导致部分视频误判为「没有音轨」。
 */
const FNVAL_ALL_DASH = 4048

async function requestPlayUrl(
  identity: Record<string, string | number>,
  cid: number,
  fnval: number,
  qn: number,
): Promise<PlayUrlData> {
  return biliFetch('/x/player/playurl', {
    params: { ...identity, cid, qn, fnver: 0, fnval, fourk: 1 },
  })
}

/**
 * 获取视频播放地址（含音频流）
 *
 * qn=0 请求最高画质；fnval 默认取全部 DASH 流（4048）。
 * 4048 里的 4K / 8K / 杜比视界位需要大会员，未登录或非会员时接口可能直接报错，
 * 所以失败或没拿到 dash 时自动退回最保守的 fnval=16，避免把「请求被拒」误判成「没有音轨」。
 */
export async function getPlayUrl(
  bvid: string,
  cid: number,
  aid?: string | number,
  options: { fnval?: number; qn?: number } = {},
): Promise<PlayUrlData> {
  const identity: Record<string, string | number> = aid ? { avid: aid } : { bvid }
  const fnval = options.fnval ?? FNVAL_ALL_DASH
  const qn = options.qn ?? 0
  if (fnval !== FNVAL_ALL_DASH) return requestPlayUrl(identity, cid, fnval, qn)
  try {
    const data = await requestPlayUrl(identity, cid, fnval, qn)
    if (data.dash) return data
    return await requestPlayUrl(identity, cid, 16, qn)
  } catch {
    return requestPlayUrl(identity, cid, 16, qn)
  }
}

/**
 * 按可播性收集所有音轨候选，顺序即优先顺序：
 * 常规 AAC（兼容性最好）→ Hi-Res 无损 → 杜比全景声（多数 WebView 解不了，放最后）
 */
export function collectAudioStreams(playData: PlayUrlData): AudioStream[] {
  const dash = playData.dash
  if (!dash) return []
  const byBandwidth = (list: AudioStream[]) => [...list].sort((a, b) => b.bandwidth - a.bandwidth)
  return [
    ...byBandwidth(dash.audio || []),
    ...(dash.flac?.audio ? [dash.flac.audio] : []),
    ...byBandwidth(dash.dolby?.audio || []),
  ]
}

/**
 * 获取最高品质的音频流 URL
 *
 * B 站音频流 ID 对照：
 * 30216: 64kbps MP3
 * 30232: 132kbps AAC
 * 30280: 192kbps AAC (高品质)
 * 30250: 杜比全景声
 * 30251: Hi-Res 无损 FLAC
 */
export function getBestAudioUrl(playData: PlayUrlData): string {
  const candidates = collectAudioStreams(playData)
  if (!candidates.length) throw new Error('该视频没有音轨')
  return candidates[0].baseUrl
}

// ===== 热门/推荐 =====

export interface PopularVideo {
  bvid: string
  aid: number
  title: string
  pic: string
  owner: VideoOwner
  stat: VideoStat
  duration: number
  cid?: number
}

export async function getPopularVideos(ps = 10, pn = 1): Promise<{ list: PopularVideo[] }> {
  return biliFetch('/x/web-interface/popular', { params: { ps, pn } })
}

export async function getRecommendedVideos(ps = 10): Promise<{ item: PopularVideo[] }> {
  return biliFetch('/x/web-interface/index/top/rcmd', { params: { ps } })
}

// ===== 音乐排行榜 =====

export interface MusicRankingItem {
  bvid: string
  aid: number
  title: string
  pic: string
  owner: VideoOwner
  stat: VideoStat
  duration: number
  cid: number
  pubdate: number
}

export async function getMusicRanking(): Promise<MusicRankingItem[]> {
  return biliFetch<MusicRankingItem[]>('/x/web-interface/ranking/region', { params: { rid: 3, day: 3 } })
}

// ===== 音乐区最新投稿（newlist，免签名 / 免登录） =====
//
// rid=3 聚合整个音乐区，tname 已带子分区（翻唱 / 音乐现场 / 原创音乐 / MV / 音乐综合），
// 因此不需要再按子分区 rid 单独请求（实测 31/29/26/30 均无数据）。

export interface RegionNewArchive {
  aid: number
  bvid: string
  cid: number
  title: string
  pic: string
  duration: number
  pubdate: number
  tname: string
  owner: VideoOwner
  stat: VideoStat
}

export async function getRegionNewlist(
  rid = 3,
  pn = 1,
  ps = 20,
): Promise<{ archives: RegionNewArchive[] }> {
  return biliFetch<{ archives: RegionNewArchive[] }>('/x/web-interface/newlist', {
    params: { rid, pn, ps },
  })
}

// ===== 音乐中心 (music.bilibili.com/pc/music-center 同源数据) =====

// 综合榜每项的关联可播放稿件（顶层 bvid 是 music-metadata 伪 id，不可 view）
export interface MusicCenterRelatedArchive {
  aid: string
  bvid: string
  cid: string
  cover: string
  title: string
  duration?: number
}

// 音乐中心曲目（综合榜 / 新歌）
// 新歌：顶层 bvid 即可播放稿件；综合榜：需取 related_archive.bvid
export interface MusicCenterItem {
  music_id: string
  music_title: string
  author: string
  bvid: string
  aid: string
  cid: string
  cover: string
  album?: string
  score?: number
  total_vv?: number
  publish_time?: string
  related_archive?: MusicCenterRelatedArchive
}

// 综合热歌榜（无需 WBI / csrf）
export async function getMusicComprehensiveRank(ps = 30): Promise<MusicCenterItem[]> {
  const data = await biliFetch<{ list: MusicCenterItem[] }>(
    '/x/centralization/interface/music/comprehensive/web/rank',
    { params: { pn: 1, ps } },
  )
  return data.list || []
}

// 新歌速递
export async function getNewMusic(): Promise<MusicCenterItem[]> {
  const data = await biliFetch<{ list: MusicCenterItem[] }>('/x/centralization/interface/new/music')
  return data.list || []
}

// ===== 收藏夹 =====

export interface FavoriteFolder {
  id: number
  title: string
  media_count: number
  /** 位标记：bit0 = 私密 */
  attr?: number
}

export async function getFavoriteFolders(mid: number): Promise<{ count: number; list: FavoriteFolder[] }> {
  return biliFetch('/x/v3/fav/folder/created/list-all', { params: { up_mid: mid } })
}

/** 收藏夹里的单个稿件（resource/list 返回的结构，只需播放需要的字段） */
export interface FavMedia {
  id: number
  bvid: string
  title: string
  cover: string
  duration: number
  upper?: { mid?: number; name?: string }
  cnt_info?: { play?: number }
  attr?: number
}

export interface FavVideoPage {
  items: FavMedia[]
  hasMore: boolean
  total: number
}

/**
 * 收藏夹内容（含默认收藏夹）。私密收藏夹同样走登录态 Cookie。
 * order: mtime = 按收藏时间倒序，和 B 站 App 一致。
 */
export async function getFavVideos(
  mediaId: number | string,
  pn = 1,
  ps = 20,
  keyword = '',
): Promise<FavVideoPage> {
  const data = await biliFetch<{
    medias: FavMedia[] | null
    has_more: boolean
    info?: { media_count?: number }
  }>('/x/v3/fav/resource/list', {
    params: { media_id: mediaId, pn, ps, keyword, order: 'mtime', type: 0, platform: 'web' },
  })
  return {
    items: data.medias || [],
    hasMore: Boolean(data.has_more),
    total: Number(data.info?.media_count) || 0,
  }
}

// ===== 完整流程：搜索 → 详情 → 音频 =====

export interface TrackSource {
  localParts?: Record<number, PartAudioSource>
  bvid: string
  aid: number
  cid: number
  title: string
  artist: string
  coverUrl: string
  duration: number
  audioUrl: string
  audioQuality: number
  audioMimeType: string
  /** 见 PartAudioSource.container：video 表示这条源是 MP4 合一流 */
  container?: 'audio' | 'video'
  parts?: VideoPage[] // 普通多 P 合集的完整时间轴，音频 URL 只对应第一个 cid。
}

export interface PartAudioSource {
  audioUrl: string
  duration: number
  audioQuality: number
  audioMimeType: string
  /** audio：独立音轨，可用 <audio> 播；video：MP4 音视频合一流，需 <video> 播 */
  container?: 'audio' | 'video'
}

/**
 * 从 playurl 数据解析音源。
 *
 * 三层兜底：
 * 1. DASH 音轨（常规 AAC / Hi-Res / 杜比）；
 * 2. 都没有时改请求 MP4 格式，取音视频合一流（<audio> 不认 video/mp4，交给 <video>）；
 * 3. 仍然没有音轨才抛错——这类稿件本身就是无声视频，不该假装播放成功。
 */
async function audioSourceFromPlayData(
  playData: PlayUrlData,
  identity?: { bvid: string; cid: number; aid?: string | number },
): Promise<PartAudioSource> {
  const candidates = collectAudioStreams(playData)
  const duration = (playData.timelength || 0) / 1000 || playData.dash?.duration || 0

  if (candidates.length) {
    const bestAudio = candidates[0]
    return {
      audioUrl: bestAudio.baseUrl,
      duration,
      audioQuality: bestAudio.quality,
      audioMimeType: bestAudio.mimeType,
      container: 'audio',
    }
  }

  if (identity) {
    try {
      // qn=16（360P 流畅）才是 MP4 唯一保证存在的清晰度；新稿件的高清只有 DASH，
      // 用 qn=64 请求 MP4 会直接失败。
      const mp4 = await getPlayUrl(identity.bvid, identity.cid, identity.aid, { fnval: 1, qn: 16 })
      const stream = [...(mp4.durl || [])].sort((a, b) => a.order - b.order)
      if (stream.length) {
        return {
          audioUrl: stream[0].url,
          duration: (mp4.timelength || 0) / 1000 || duration,
          audioQuality: mp4.quality || 0,
          audioMimeType: 'video/mp4',
          container: 'video',
        }
      }
    } catch {
      // 兜底请求本身失败时按「没有音轨」处理，不把接口错误抛给用户
    }
  }

  throw new Error('该视频没有音轨')
}

/** 合集跳转或连续播放时，只提取目标 cid，避免反复请求整个视频详情。 */
export async function extractAudioPart(bvid: string, cid: number): Promise<PartAudioSource> {
  return audioSourceFromPlayData(await getPlayUrl(bvid, cid), { bvid, cid })
}

/**
 * 一键从 B 站视频提取音频源
 *
 * 流程：搜索关键词 → 获取视频详情 → 获取音频流 → 返回 TrackSource
 */
export async function extractAudioFromSearch(
  keyword: string,
  index = 0,
): Promise<TrackSource> {
  const searchResult = await searchVideo(keyword, 1, 10)
  if (!searchResult.result?.length) {
    throw new Error(`未找到相关视频: ${keyword}`)
  }

  const video = searchResult.result[index]
  return extractAudioFromVideo(video.bvid)
}

/**
 * 从指定 BV 号提取音频源
 *
 * fallback：音乐中心曲目的顶层 avid+cid。部分曲目的 bvid 稿件已不存在
 * （/x/web-interface/view 返回 -404），但其音乐原生流可经 avid+cid 直取。
 */
export async function extractAudioFromVideo(
  bvid: string,
  fallback?: { aid?: string | number; cid?: string | number },
): Promise<TrackSource> {
  try {
    const detail = await getVideoDetail(bvid)
    const playData = await getPlayUrl(bvid, detail.cid, detail.aid)
    const audioSource = await audioSourceFromPlayData(playData, { bvid, cid: detail.cid, aid: detail.aid })
    // 交互视频可能含有零时长分支，不能当作普通连续合集处理。
    const parts = detail.pages?.length > 1 && detail.pages.every(page => page.duration > 0)
      ? detail.pages
      : undefined
    const partDuration = audioSource.duration
      || detail.pages?.find(page => page.cid === detail.cid)?.duration
      || (detail.videos <= 1 ? detail.duration : 0)

    return {
      bvid: detail.bvid,
      aid: detail.aid,
      cid: detail.cid,
      title: detail.title,
      artist: detail.owner.name,
      coverUrl: toHttpsUrl(detail.pic),
      ...audioSource,
      duration: parts ? parts.reduce((total, part) => total + part.duration, 0) : partDuration,
      parts,
    }
  } catch (e) {
    if (fallback?.aid && fallback?.cid) {
      return extractAudioByAvidCid(fallback.aid, fallback.cid, bvid)
    }
    throw e
  }
}

/**
 * 用 avid + cid 直取音频流（bvid 稿件 -404 时的回退）
 *
 * 不经 view 接口，故 title/artist/cover 留空，由调用方保留已有展示信息。
 */
async function extractAudioByAvidCid(
  aid: string | number,
  cid: string | number,
  bvid = '',
): Promise<TrackSource> {
  const playData = await getPlayUrl(bvid, Number(cid), aid)
  const audioSource = await audioSourceFromPlayData(playData, { bvid, cid: Number(cid), aid })

  return {
    bvid,
    aid: Number(aid) || 0,
    cid: Number(cid) || 0,
    title: '',
    artist: '',
    coverUrl: '',
    ...audioSource,
  }
}

// ===== 扫码登录 =====

export interface QrCodeData {
  url: string
  qrcodeKey: string
}

// ===== 播放器字幕（UP 主 CC / B 站 AI 语音识别）=====

export interface PlayerSubtitleItem {
  lan: string
  lan_doc: string
  subtitle_url: string
}

/**
 * 取某个分 P 的字幕列表。
 * AI 字幕（lan = ai-zh）只在请求带登录 Cookie 时返回；游客态只能看到 UP 主手动上传的字幕。
 * 两个入口都试一遍：wbi/v2 是现行接口，v2 是不依赖 WBI key 的兜底。
 */
export async function getPlayerSubtitles(
  bvid: string,
  cid: number | string,
): Promise<PlayerSubtitleItem[]> {
  const referer = `https://www.bilibili.com/video/${bvid}`
  try {
    const query = await encodeWbi({ bvid, cid })
    const data = await requestBiliJson(`${BILI_API}/x/player/wbi/v2?${query}`, referer)
    const list = data?.data?.subtitle?.subtitles
    if (Array.isArray(list) && list.length) return list as PlayerSubtitleItem[]
  } catch {
    // WBI key 取不到时往下走老接口
  }
  try {
    const data = await requestBiliJson(
      `${BILI_API}/x/player/v2?bvid=${encodeURIComponent(bvid)}&cid=${encodeURIComponent(String(cid))}`,
      referer,
    )
    const list = data?.data?.subtitle?.subtitles
    return Array.isArray(list) ? (list as PlayerSubtitleItem[]) : []
  } catch {
    return []
  }
}

export interface QrPollResult {
  code: number
  status: number
  message: string
  url: string
}

/**
 * 生成扫码登录二维码
 */
export async function generateQrCode(): Promise<QrCodeData> {
  const resp = await fetch(`${BILI_API.replace('api', 'passport')}/x/passport-login/web/qrcode/generate`, {
    credentials: 'include',
    headers: { Referer: 'https://passport.bilibili.com/login' },
  })
  const data = await resp.json()
  if (data.code !== 0) {
    throw new BiliApiError(data.code, data.message, 'qrGenerate')
  }
  return {
    url: data.data.url,
    qrcodeKey: data.data.qrcode_key,
  }
}

/**
 * 轮询二维码扫描状态
 *
 * status:
 * 86100 = 未扫码
 * 86090 = 已扫码未确认
 * 0     = 登录成功
 */
export async function pollQrCode(qrcodeKey: string): Promise<QrPollResult> {
  const resp = await fetch(
    `${BILI_API.replace('api', 'passport')}/x/passport-login/web/qrcode/poll?qrcode_key=${qrcodeKey}`,
    {
      credentials: 'include',
      headers: { Referer: 'https://passport.bilibili.com/login' },
    },
  )
  const data = await resp.json()
  // 外层 code 是 API 结果，内层 data.code 才是扫码状态
  return {
    code: data.data?.code ?? data.code,
    status: data.data?.code ?? data.code,
    message: data.data?.message || data.message,
    url: data.data?.url || '',
  }
}
