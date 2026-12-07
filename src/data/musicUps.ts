import type { Subscription } from '@/services/subscriptions'

/**
 * 预制音乐 UP 主名单。
 * 全部为音乐区真实账号（mid / 头像 / 粉丝数来自 B 站用户搜索接口），
 * 按内容类型分组，用户可在订阅管理页自行增删。
 */
export type UpCategory = '翻唱' | '原创' | '演奏' | '搬运'

export interface FeaturedUp {
  mid: number
  name: string
  avatar: string
  fans: number
  category: UpCategory
  note: string
}

export const FEATURED_UPS: FeaturedUp[] = [
  {
    mid: 486183, name: '排骨教主', fans: 2950786, category: '翻唱', note: '古风翻唱，产量稳定',
    avatar: 'https://i2.hdslb.com/bfs/face/d0b2364e42e336a6d32ca3c2ec4d76cc5b3d2f42.jpg',
  },
  {
    mid: 284120, name: '三无Marblue', fans: 2269662, category: '翻唱', note: '女声翻唱，音色辨识度高',
    avatar: 'https://i0.hdslb.com/bfs/face/5ae69421a3a9ae956fc36eced71a4b5d2f8151ec.jpg',
  },
  {
    mid: 3046429, name: '祖娅纳惜', fans: 2306539, category: '翻唱', note: '高音翻唱，曲风跨度大',
    avatar: 'https://i1.hdslb.com/bfs/face/a030f22e9b9ecc044f38d64b5800a1b9d31f5a91.jpg',
  },
  {
    mid: 9550310, name: '萧忆情Alex', fans: 1535457, category: '翻唱', note: '男声古风翻唱',
    avatar: 'https://i2.hdslb.com/bfs/face/23e06e7a6c685ef04a6ad23f6ed85d966adc5a65.jpg',
  },
  {
    mid: 1951038, name: '哦漏QAQ', fans: 1372949, category: '翻唱', note: '翻唱老将，选曲偏经典',
    avatar: 'https://i2.hdslb.com/bfs/face/eeb1482e13d915fce15cda71b2d0c8a76d706fd2.jpg',
  },
  {
    mid: 282994, name: '泠鸢yousa', fans: 3415490, category: '原创', note: '原创与翻唱，更新频繁',
    avatar: 'https://i2.hdslb.com/bfs/garb/22d62658a1810625bd569cf84a33f5555fe06984.png',
  },
  {
    mid: 2460656, name: '银临', fans: 1536153, category: '原创', note: '古风原创，专辑级制作',
    avatar: 'https://i0.hdslb.com/bfs/face/90a164bf05074dd51177af305ec54a6f96d2e5f9.jpg',
  },
  {
    mid: 423442, name: 'KBShinya', fans: 2020009, category: '原创', note: '原创歌曲，编曲向',
    avatar: 'https://i1.hdslb.com/bfs/face/e5ea8b564d0e3d3f00b087311bf0ebb2c0f86592.jpg',
  },
  {
    mid: 2374194, name: '墨韵Moyun', fans: 2330006, category: '演奏', note: '古筝演奏，改编为主',
    avatar: 'https://i2.hdslb.com/bfs/face/9b5cd5be37b2009f3c0ba3eeb56004009f2cb31c.jpg',
  },
  {
    mid: 36821228, name: '自得琴社', fans: 253692, category: '演奏', note: '国乐合奏，画面讲究',
    avatar: 'https://i1.hdslb.com/bfs/face/2575ba708edaf7fc1fa9eb36c1b1395d535b77bc.jpg',
  },
  {
    mid: 518252516, name: 'Crescent珅', fans: 338, category: '搬运', note: 'Live Session 搬运',
    avatar: 'https://i2.hdslb.com/bfs/face/f00a171e2d33ce0a2305212421072f9a7188e27a.jpg',
  },
  {
    mid: 2111005622, name: 'Abandon不放弃', fans: 6, category: '搬运', note: '现场与 MV 搬运',
    avatar: 'https://i1.hdslb.com/bfs/face/1f5effd1de3f4d605ea5306525f0ad07160d760a.jpg',
  },
]

export const UP_CATEGORIES: UpCategory[] = ['翻唱', '原创', '演奏', '搬运']

/** 首次进入默认订阅这几位，保证首页不是空的，用户可以随时取消。 */
export const DEFAULT_SUBSCRIBED_MIDS: number[] = [2374194, 282994, 486183, 518252516, 36821228, 284120]

export function toSubscription(up: FeaturedUp, since = Date.now()): Subscription {
  return { mid: up.mid, name: up.name, avatar: up.avatar, category: up.category, fans: up.fans, since }
}
