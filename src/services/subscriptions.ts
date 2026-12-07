import { DEFAULT_SUBSCRIBED_MIDS, FEATURED_UPS, toSubscription, type UpCategory } from '@/data/musicUps'
import { getUserVideos } from '@/services/api'

export interface Subscription {
  mid: number
  name: string
  avatar: string
  category: UpCategory
  fans: number
  since: number
}

const SUB_KEY = 'bl_subscriptions_v2'
const PAGE_SIZE = 20

export function loadSubscriptions(): Subscription[] {
  try {
    const raw = localStorage.getItem(SUB_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        return parsed
          .filter((s) => Number.isFinite(s?.mid))
          .map((s) => ({
            mid: Number(s.mid),
            name: String(s.name || ''),
            avatar: String(s.avatar || ''),
            category: (s.category || '翻唱') as UpCategory,
            fans: Number(s.fans || 0),
            since: Number(s.since || Date.now()),
          }))
      }
    }
  } catch {
    // localStorage 不可用时退回默认
  }
  const defaults = FEATURED_UPS.filter((u) => DEFAULT_SUBSCRIBED_MIDS.includes(u.mid)).map((u) => toSubscription(u))
  saveSubscriptions(defaults)
  return defaults
}

export function saveSubscriptions(list: Subscription[]) {
  try {
    localStorage.setItem(SUB_KEY, JSON.stringify(list))
  } catch {
    // ignore
  }
}

/** 订阅/取消订阅，返回新的订阅列表。 */
export function toggleSubscription(list: Subscription[], mid: number): Subscription[] {
  const exists = list.some((s) => s.mid === mid)
  if (exists) {
    const next = list.filter((s) => s.mid !== mid)
    saveSubscriptions(next)
    return next
  }
  const up = FEATURED_UPS.find((u) => u.mid === mid)
  if (!up) return list
  const next = [...list, toSubscription(up)]
  saveSubscriptions(next)
  return next
}

export function subscribeAll(list: Subscription[], mids: number[]): Subscription[] {
  const map = new Map(list.map((s) => [s.mid, s]))
  for (const mid of mids) {
    if (!map.has(mid)) {
      const up = FEATURED_UPS.find((u) => u.mid === mid)
      if (up) map.set(mid, toSubscription(up))
    }
  }
  const next = [...map.values()]
  saveSubscriptions(next)
  return next
}

// ===== 订阅时间线 =====

export interface SubFeedItem {
  bvid: string
  title: string
  coverUrl: string
  duration: number
  play: number
  created: number
  up: string
  avatar: string
  mid: number
  category: UpCategory
}

// UP 主自己的投稿里也可能混进合集、切片、直播回放，统一挡掉
const FEED_NOISE = /(合集|歌单|盘点|切片|剪辑|解说|reaction|反应视频|教程|教学|课程|直播回放|直播录像|录播|\bcut\b|\bpart\s*\d)/i

function keep(item: SubFeedItem): boolean {
  if (!item.bvid || !item.title) return false
  if (item.duration < 60 || item.duration > 15 * 60) return false
  return !FEED_NOISE.test(item.title)
}

/** 取某一位 UP 的指定页投稿。 */
async function fetchUpPage(sub: Subscription, page: number): Promise<SubFeedItem[]> {
  const data = await getUserVideos(sub.mid, page, PAGE_SIZE, sub.name)
  return data.items.map((v) => ({
    bvid: v.bvid,
    title: v.title,
    coverUrl: v.coverUrl,
    duration: v.duration,
    play: v.play,
    created: v.created,
    up: sub.name,
    avatar: sub.avatar,
    mid: sub.mid,
    category: sub.category,
  })).filter(keep)
}

/**
 * 汇总所有订阅 UP 的第 page 页投稿，按发布时间倒序。
 * 并发控制为 3，避免一次打满 B 站空间接口触发风控。
 *
 * 单个 UP 失败不影响整条时间线，但**全部 UP 都失败**时必须抛错，
 * 否则上层无法区分「真的没有更多投稿」和「这一页拉取失败」，
 * 加载更多会静默退回「已经到底了」。
 */
export async function fetchSubscriptionPage(
  subs: Subscription[],
  page: number,
): Promise<SubFeedItem[]> {
  const all: SubFeedItem[] = []
  const queue = [...subs]
  const total = queue.length
  let failed = 0
  const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
    while (queue.length) {
      const sub = queue.shift()!
      try {
        all.push(...await fetchUpPage(sub, page))
      } catch {
        // 单个 UP 失败不影响整条时间线
        failed += 1
      }
    }
  })
  await Promise.all(workers)
  if (total > 0 && failed === total) {
    throw new Error('订阅时间线加载失败')
  }
  const seen = new Set<string>()
  return all
    .filter((item) => {
      if (seen.has(item.bvid)) return false
      seen.add(item.bvid)
      return true
    })
    .sort((a, b) => b.created - a.created)
}
