import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { MoreHorizontal, Music, Play, RefreshCw, Users } from 'lucide-react'
import { useAuth } from '@/contexts/AuthContext'
import { usePlayer } from '@/contexts/PlayerContext'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import { useRouteActive } from '@/contexts/RouteActiveContext'
import { usePullRefresh } from '@/hooks/usePullRefresh'
import ListActions from '@/components/bili/ListActions'
import { Empty, FeedSkeleton, Page, Section, Spinner, TrackRow } from '@/components/bili/ui'
import { fetchSubscriptionPage, loadSubscriptions, type SubFeedItem, type Subscription } from '@/services/subscriptions'
import { formatAgo, formatDuration } from '@/utils/format'
import type { Track } from '@/types'

function feedToTrack(item: SubFeedItem): Track {
  return {
    id: item.bvid,
    title: item.title,
    artist: item.up,
    coverUrl: item.coverUrl,
    duration: item.duration,
    videoUrl: `https://www.bilibili.com/video/${item.bvid}`,
    bvid: item.bvid,
    playCount: item.play,
    isLiked: false,
  }
}

function appendDedup(prev: SubFeedItem[], list: SubFeedItem[]): SubFeedItem[] {
  const seen = new Set(prev.map((i) => i.bvid))
  return [...prev, ...list.filter((i) => !seen.has(i.bvid))]
}

const SHELF_LIMIT = 12

type ShelfProps = {
  items: SubFeedItem[]
  currentId?: string
  playing: boolean
  onPlay: (item: SubFeedItem) => void
  onMore: (item: SubFeedItem) => void
}

/** 横滑卡组：3:4 卡 + 吸附，对齐 MeiloX 首页 RecommendCard 排布 */
function Shelf({ items, currentId, playing, onPlay, onMore }: ShelfProps) {
  return (
    <div className="am-shelf" role="list">
      {items.map((item) => (
        <div
          key={item.bvid}
          className={`am-card${currentId === item.bvid ? ' is-cur' : ''}`}
          role="listitem"
          tabIndex={0}
          onClick={() => onPlay(item)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              onPlay(item)
            }
          }}
        >
          {item.coverUrl ? <img className="am-card__img" src={item.coverUrl} alt="" loading="lazy" /> : null}
          <span className="am-card__shade" aria-hidden="true" />
          {item.duration > 0 && <span className="am-card__dur">{formatDuration(item.duration)}</span>}
          <button
            type="button"
            className="am-card__more"
            aria-label="更多操作"
            onClick={(event) => {
              event.stopPropagation()
              onMore(item)
            }}
          >
            <MoreHorizontal size={16} />
          </button>
          <span className="am-card__txt">
            <span className="am-card__meta">{item.up}</span>
            <span className="am-card__tt">{item.title}</span>
          </span>
          {currentId === item.bvid && playing && (
            <span className="am-card__eq" aria-hidden="true">
              <i /><i /><i />
            </span>
          )}
        </div>
      ))}
    </div>
  )
}

type FeedSnapshot = {
  signature: string
  items: SubFeedItem[]
  done: boolean
  page: number
}

/** 返回 tab 时直接复用上一次时间线，避免重新挂载出现整屏 spinner / 闪白 */
let feedSnapshot: FeedSnapshot | null = null

function feedSignature(subs: Subscription[]): string {
  return subs.map(sub => sub.mid).sort((a, b) => a - b).join(',')
}

function readFeedSnapshot(subs: Subscription[]): FeedSnapshot | null {
  if (!feedSnapshot) return null
  return feedSnapshot.signature === feedSignature(subs) ? feedSnapshot : null
}

export default function Recommend() {
  const navigate = useNavigate()
  const player = usePlayer()
  const { isLoggedIn, username, avatar } = useAuth()
  const { openMenu } = useTrackMenu()
  const active = useRouteActive()
  const [subs, setSubs] = useState<Subscription[]>(() => loadSubscriptions())
  const signature = feedSignature(subs)
  const initialFeedRef = useRef<FeedSnapshot | null>(readFeedSnapshot(subs))
  // 已经按哪份订阅加载过：签名不变就不重复拉取；没有可用快照时首帧就要拉
  const loadedSignatureRef = useRef<string | null>(initialFeedRef.current ? signature : null)
  const [items, setItems] = useState<SubFeedItem[]>(() => initialFeedRef.current?.items ?? [])
  const [selectedMid, setSelectedMid] = useState<number | null>(null)
  const [compact, setCompact] = useState(false)
  const [loading, setLoading] = useState(() => !initialFeedRef.current)
  const [loadingMore, setLoadingMore] = useState(false)
  const [done, setDone] = useState(() => initialFeedRef.current?.done ?? false)
  const [error, setError] = useState(false)
  // 加载更多失败单独记，不要和整页首屏失败共用 error（否则整页会被错误态替换）
  const [moreError, setMoreError] = useState(false)
  const pageRef = useRef(initialFeedRef.current?.page ?? 1)

  // 选中单个 UP 时，为其维护独立缓存、分页计数与加载状态，避免拉全部订阅的下一页
  const [upCache, setUpCache] = useState<Record<number, SubFeedItem[]>>({})
  const [upLoading, setUpLoading] = useState<Record<number, boolean>>({})
  const [upDone, setUpDone] = useState<Record<number, boolean>>({})
  const [upError, setUpError] = useState<Record<number, boolean>>({})
  const upPageRef = useRef<Record<number, number>>({})

  const load = async (current: Subscription[]) => {
    setLoading(true)
    setError(false)
    setMoreError(false)
    setDone(false)
    pageRef.current = 1
    setItems([])
    if (!current.length) {
      setLoading(false)
      setDone(true)
      return
    }
    try {
      const list = await fetchSubscriptionPage(current, 1)
      setItems(list)
      setDone(list.length === 0)
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }

  // 下拉刷新：丢掉会话快照，从第一页重新拉
  usePullRefresh(async () => {
    const current = loadSubscriptions()
    setSubs(current)
    feedSnapshot = null
    await load(current)
  }, active)

  // 页面保活后不会重新挂载：回到这个 tab 时重新读一次订阅（订阅管理页可能改过）
  useEffect(() => {
    if (!active) return
    setSubs(loadSubscriptions())
  }, [active])

  // 订阅集合变了才重新拉取；没变就沿用会话内快照，不出现整屏 spinner
  useEffect(() => {
    if (loadedSignatureRef.current === signature) return
    loadedSignatureRef.current = signature
    const snapshot = readFeedSnapshot(subs)
    if (snapshot) {
      setItems(snapshot.items)
      setDone(snapshot.done)
      setError(false)
      setMoreError(false)
      setLoading(false)
      pageRef.current = snapshot.page
      return
    }
    void load(subs)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature])

  // 选中的 UP 被取消订阅后回到「全部」
  useEffect(() => {
    if (selectedMid !== null && !subs.some(sub => sub.mid === selectedMid)) setSelectedMid(null)
  }, [subs, selectedMid])

  useEffect(() => {
    if (loading || !subs.length || (!items.length && !done)) return
    feedSnapshot = {
      signature: feedSignature(subs),
      items,
      done,
      page: pageRef.current,
    }
  }, [items, done, loading, subs])

  const loadUpFirst = async (sub: Subscription) => {
    setUpLoading((prev) => ({ ...prev, [sub.mid]: true }))
    setUpError((prev) => ({ ...prev, [sub.mid]: false }))
    try {
      const list = await fetchSubscriptionPage([sub], 1)
      upPageRef.current[sub.mid] = 1
      setUpCache((prev) => ({ ...prev, [sub.mid]: list }))
      setUpDone((prev) => ({ ...prev, [sub.mid]: list.length === 0 }))
    } catch {
      setUpError((prev) => ({ ...prev, [sub.mid]: true }))
    } finally {
      setUpLoading((prev) => ({ ...prev, [sub.mid]: false }))
    }
  }

  const selectUp = (mid: number | null) => {
    setSelectedMid(mid)
    if (mid === null) return
    if (mid in upCache || upLoading[mid]) return
    const sub = subs.find((s) => s.mid === mid)
    if (sub) void loadUpFirst(sub)
  }

  const loadMore = async () => {
    // 全部订阅：按全局分页计数拉取下一页
    if (selectedMid === null) {
      if (loadingMore || done) return
      setLoadingMore(true)
      setMoreError(false)
      try {
        const next = pageRef.current + 1
        const list = await fetchSubscriptionPage(subs, next)
        pageRef.current = next
        if (!list.length) {
          setDone(true)
        } else {
          setItems((prev) => appendDedup(prev, list))
        }
      } catch {
        // 失败保留当前页，按钮进入可重试态；重试时 pageRef 未推进，会重拉同一页
        setMoreError(true)
      } finally {
        setLoadingMore(false)
      }
      return
    }

    // 选中单个 UP：只拉这位 UP 的下一页，分页计数独立维护
    const sub = subs.find((s) => s.mid === selectedMid)
    if (!sub || upLoading[sub.mid] || upDone[sub.mid]) return
    setUpLoading((prev) => ({ ...prev, [sub.mid]: true }))
    setUpError((prev) => ({ ...prev, [sub.mid]: false }))
    try {
      const next = (upPageRef.current[sub.mid] ?? 1) + 1
      const list = await fetchSubscriptionPage([sub], next)
      upPageRef.current[sub.mid] = next
      if (!list.length) {
        setUpDone((prev) => ({ ...prev, [sub.mid]: true }))
      } else {
        setUpCache((prev) => ({ ...prev, [sub.mid]: appendDedup(prev[sub.mid] ?? [], list) }))
      }
    } catch {
      setUpError((prev) => ({ ...prev, [sub.mid]: true }))
    } finally {
      setUpLoading((prev) => ({ ...prev, [sub.mid]: false }))
    }
  }

  const selectedSub = subs.find((s) => s.mid === selectedMid) ?? null
  const visible = selectedMid === null ? items : upCache[selectedMid] ?? []

  // 一次遍历算出每个 mid 的投稿数，避免在 chips 的 map 里反复 filter 全量数组
  const countByMid = useMemo(() => {
    const map = new Map<number, number>()
    for (const item of items) map.set(item.mid, (map.get(item.mid) ?? 0) + 1)
    return map
  }, [items])

  // 卡组只铺一屏多一点，其余交给「查看全部」
  // 首卡已在 hero 出现过，卡组从第二条开始，避免首屏重复
  const shelfItems = visible.slice(1, 1 + SHELF_LIMIT)
  const olderItems = visible.slice(1 + SHELF_LIMIT, 1 + SHELF_LIMIT * 2)
  const handlePlay = (item: SubFeedItem) => player.playNow(feedToTrack(item))
  const tracks = visible.map(feedToTrack)
  const hero = visible[0]
  const today = new Date()
  const dateLabel = `${today.getMonth() + 1}月${today.getDate()}日 · ${['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][today.getDay()]}`

  const moreState: 'idle' | 'loading' | 'error' | 'done' =
    selectedMid === null
      ? loadingMore ? 'loading' : moreError ? 'error' : done ? 'done' : 'idle'
      : selectedSub
        ? upLoading[selectedSub.mid] ? 'loading'
          : upError[selectedSub.mid] ? 'error'
          : upDone[selectedSub.mid] ? 'done'
          : 'idle'
        : 'idle'

  if (loading) {
    return (
      <Page>
        <div className="am-head">
          <div className="am-head__top">
            <span className="am-head__date">{dateLabel}</span>
          </div>
          <h1>现在就听</h1>
        </div>
        <FeedSkeleton rows={5} />
      </Page>
    )
  }

  if (!subs.length) {
    return (
      <Page>
        <Empty
          icon={<Users size={22} />}
          title="还没有订阅任何 UP 主"
          desc="我们预选了一批音乐区优质 UP，挑几位订阅后，这里会出现他们的投稿时间线。"
          action={<button type="button" className="bl-btn bl-btn--pri" onClick={() => navigate('/subs')}>去挑选 UP 主</button>}
        />
      </Page>
    )
  }

  if (error && !items.length) {
    return (
      <Page>
        <Empty
          icon={<RefreshCw size={22} />}
          title="时间线加载失败"
          desc="投稿接口可能存在风控，稍后重试或先减少订阅数量。"
          action={<button type="button" className="bl-btn bl-btn--pri" onClick={() => void load(subs)}>重新加载</button>}
        />
      </Page>
    )
  }

  const upFirstFailed = selectedSub != null && upError[selectedSub.mid] && visible.length === 0

  return (
    <Page>
      <div className="am-head">
        <div className="am-head__top">
          <span className="am-head__date">{dateLabel}</span>
          <button
            type="button"
            className="am-head__avatar"
            onClick={() => navigate('/mine')}
            aria-label={isLoggedIn ? username : '我的'}
          >
            {isLoggedIn && avatar ? <img src={avatar} alt="" /> : (username || '方').slice(0, 1)}
          </button>
        </div>
        <h1>现在就听</h1>
      </div>

      {hero ? (
        <button type="button" className="am-hero" onClick={() => handlePlay(hero)} aria-label={`播放 ${hero.title}`}>
          {hero.coverUrl ? <img src={hero.coverUrl} alt="" /> : null}
          <span className="am-hero__shade" aria-hidden="true" />
          <span className="am-hero__copy">
            <span className="am-hero__kicker">最新投稿</span>
            <span className="am-hero__title">{hero.title}</span>
            <span className="am-hero__sub">{hero.up} · {formatAgo(hero.created)}</span>
          </span>
          <span className="am-hero__play"><Play size={19} fill="currentColor" /></span>
        </button>
      ) : null}

      <div className="bl-subbar">
        <div className="bl-subbar__hd">
          <b>订阅的 UP</b>
          <span>{subs.length} 位</span>
          <button type="button" className="bl-subbar__manage" onClick={() => navigate('/subs')}>
            管理
          </button>
        </div>
        <div className="bl-subbar__chips">
          <button
            type="button"
            className={`bl-upchip${selectedMid === null ? ' is-on' : ''}`}
            onClick={() => selectUp(null)}
          >
            <span className="bl-upchip__all">全部</span>
            <span aria-hidden="true">{items.length}</span>
          </button>
          {subs.map((sub) => {
            const count = countByMid.get(sub.mid) ?? 0
            return (
              <button
                key={sub.mid}
                type="button"
                className={`bl-upchip${selectedMid === sub.mid ? ' is-on' : ''}`}
                onClick={() => selectUp(sub.mid)}
                title={sub.name}
              >
                <img src={sub.avatar} alt="" loading="lazy" />
                <span>{sub.name}</span>
                {count > 0 && <span aria-hidden="true">{count}</span>}
              </button>
            )
          })}
        </div>
      </div>

      <div className="bl-reco-sec">
      <Section
        title="最近更新"
        count={`${visible.length} 条`}
        actions={(
          <>
            <div className="bl-seg" role="group" aria-label="列表密度">
              <button
                type="button"
                aria-pressed={!compact}
                className={!compact ? 'is-on' : ''}
                onClick={() => setCompact(false)}
              >
                大图
              </button>
              <button
                type="button"
                aria-pressed={compact}
                className={compact ? 'is-on' : ''}
                onClick={() => setCompact(true)}
              >
                紧凑
              </button>
            </div>
            <ListActions tracks={tracks} compact />
          </>
        )}
      >
        {selectedSub && upLoading[selectedSub.mid] && visible.length === 0 ? (
          <div style={{ padding: 40, display: 'grid', placeItems: 'center' }}><Spinner size={22} /></div>
        ) : upFirstFailed ? (
          <Empty
            icon={<RefreshCw size={20} />}
            title="这位 UP 的投稿加载失败"
            desc="接口可能存在风控，点击重试重新拉取。"
            action={(
              <button
                type="button"
                className="bl-btn bl-btn--pri"
                onClick={() => selectedSub && void loadUpFirst(selectedSub)}
              >
                重新加载
              </button>
            )}
          />
        ) : visible.length === 0 ? (
          <Empty
            icon={<Music size={20} />}
            title="这段时间还没有投稿"
            desc={selectedMid === null ? '换个时间再来看看。' : '这位 UP 最近没更新，或者还没加载到它的投稿。'}
          />
        ) : compact ? (
          <div className="bl-list">
            {visible.map((item) => (
              <TrackRow
                key={item.bvid}
                track={feedToTrack(item)}
                current={player.currentTrack?.id === item.bvid}
                playing={player.isPlaying}
                subtitle={`${item.up} · ${formatAgo(item.created)}`}
                onPlay={() => handlePlay(item)}
                onMore={() => openMenu(feedToTrack(item))}
              />
            ))}
          </div>
        ) : (
          <Shelf
            items={shelfItems}
            currentId={player.currentTrack?.id}
            playing={player.isPlaying}
            onPlay={handlePlay}
            onMore={(item) => openMenu(feedToTrack(item))}
          />
        )}

        {visible.length > 0 && compact && (
          <button
            type="button"
            className={`bl-tlmore${moreState === 'error' ? ' bl-tlmore--error' : ''}`}
            disabled={moreState === 'loading' || moreState === 'done'}
            onClick={() => void loadMore()}
          >
            {moreState === 'loading' ? '加载中…'
              : moreState === 'error' ? '加载失败，点击重试'
              : moreState === 'done'
                ? selectedSub ? `已到 ${selectedSub.name} 的最新投稿` : '已经到底了'
                : '加载更多'}
          </button>
        )}
      </Section>

      {!compact && olderItems.length > 0 && (
        <Section title="更早的更新" count={`${Math.max(visible.length - 13, 0)} 条`}>
          <Shelf
            items={olderItems}
            currentId={player.currentTrack?.id}
            playing={player.isPlaying}
            onPlay={handlePlay}
            onMore={(item) => openMenu(feedToTrack(item))}
          />
        </Section>
      )}
      {!compact && visible.length > SHELF_LIMIT && (
        <button type="button" className="am-shelf__all" onClick={() => setCompact(true)}>
          查看全部 {visible.length} 条
        </button>
      )}
      </div>
    </Page>
  )
}
