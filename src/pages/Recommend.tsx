import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { MoreHorizontal, Music, RefreshCw, Settings2, Users } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import ListActions from '@/components/bili/ListActions'
import { Cover, Empty, Page, Section, Spinner } from '@/components/bili/ui'
import { fetchSubscriptionPage, loadSubscriptions, type SubFeedItem, type Subscription } from '@/services/subscriptions'
import { formatAgo } from '@/utils/format'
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

function dayLabel(ts: number): string {
  const d = new Date(ts * 1000)
  const now = new Date()
  const same = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (same(d, now)) return '今天'
  const yesterday = new Date(now.getTime() - 86400000)
  if (same(d, yesterday)) return '昨天'
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

export default function Recommend() {
  const navigate = useNavigate()
  const player = usePlayer()
  const { openMenu } = useTrackMenu()
  const [subs] = useState<Subscription[]>(() => loadSubscriptions())
  const [items, setItems] = useState<SubFeedItem[]>([])
  const [selectedMid, setSelectedMid] = useState<number | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState(false)
  const pageRef = useRef(1)

  const load = async (current: Subscription[]) => {
    setLoading(true)
    setError(false)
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

  useEffect(() => {
    void load(subs)
    // subs 只在进入页面时读取一次；订阅管理页返回时会重新挂载
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subs])

  const loadMore = async () => {
    if (loadingMore || done) return
    setLoadingMore(true)
    try {
      const next = pageRef.current + 1
      const list = await fetchSubscriptionPage(subs, next)
      pageRef.current = next
      if (!list.length) {
        setDone(true)
      } else {
        setItems((prev) => {
          const seen = new Set(prev.map((i) => i.bvid))
          return [...prev, ...list.filter((i) => !seen.has(i.bvid))]
        })
      }
    } catch {
      // 失败可重试
    } finally {
      setLoadingMore(false)
    }
  }

  const visible = useMemo(
    () => (selectedMid === null ? items : items.filter((i) => i.mid === selectedMid)),
    [items, selectedMid],
  )

  const grouped = useMemo(() => {
    const groups: { label: string; list: SubFeedItem[] }[] = []
    for (const item of visible) {
      const label = dayLabel(item.created)
      const last = groups[groups.length - 1]
      if (last && last.label === label) last.list.push(item)
      else groups.push({ label, list: [item] })
    }
    return groups
  }, [visible])

  const handlePlay = (item: SubFeedItem) => player.playNow(feedToTrack(item))
  const tracks = visible.map(feedToTrack)

  if (loading) {
    return <Page><div style={{ padding: 56, display: 'grid', placeItems: 'center' }}><Spinner size={26} /></div></Page>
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

  return (
    <Page>
      <div className="bl-subbar">
        <div className="bl-subbar__hd">
          <b>我的订阅</b>
          <span>{subs.length} 位 UP</span>
          <button type="button" className="bl-subbar__manage" onClick={() => navigate('/subs')}>
            <Settings2 size={13} />管理
          </button>
        </div>
        <div className="bl-subbar__chips">
          <button
            type="button"
            className={`bl-upchip${selectedMid === null ? ' is-on' : ''}`}
            onClick={() => setSelectedMid(null)}
          >
            <span className="bl-upchip__all">全部</span>
            <i>{items.length}</i>
          </button>
          {subs.map((sub) => {
            const count = items.filter((i) => i.mid === sub.mid).length
            return (
              <button
                key={sub.mid}
                type="button"
                className={`bl-upchip${selectedMid === sub.mid ? ' is-on' : ''}`}
                onClick={() => setSelectedMid(sub.mid)}
                title={sub.name}
              >
                <img src={sub.avatar} alt="" loading="lazy" />
                <span>{sub.name}</span>
                {count > 0 && <i>{count}</i>}
              </button>
            )
          })}
        </div>
      </div>

      <Section
        title={<><Music size={16} color="var(--bl-text-2)" />订阅时间线</>}
        count={`${visible.length} 条`}
        actions={<ListActions tracks={tracks} />}
      >
        {visible.length === 0 ? (
          <Empty
            icon={<Music size={20} />}
            title="这段时间还没有投稿"
            desc={selectedMid === null ? '换个时间再来看看。' : '这位 UP 最近没更新，或者还没加载到它的投稿。'}
          />
        ) : (
          <div className="bl-feed">
            {grouped.map((group) => (
              <div key={group.label} className="bl-feed__group">
                <div className="bl-feed__day"><span>{group.label}</span></div>
                {group.list.map((item) => (
                  <div
                    key={item.bvid}
                    className={`bl-feedrow${player.currentTrack?.id === item.bvid ? ' is-cur' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => handlePlay(item)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        handlePlay(item)
                      }
                    }}
                  >
                    <Cover src={item.coverUrl} duration={item.duration} plays={item.play} />
                    <div className="bl-feedrow__main">
                      <div className="bl-feedrow__tt">{item.title}</div>
                      <div className="bl-feedrow__mt">
                        <img className="bl-feedrow__ava" src={item.avatar} alt="" loading="lazy" />
                        <span className="bl-feedrow__up">{item.up}</span>
                        <span className="bl-feedrow__dot" />
                        <span>{formatAgo(item.created)}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="bl-more"
                      aria-label="更多操作"
                      onClick={(event) => {
                        event.stopPropagation()
                        openMenu(feedToTrack(item))
                      }}
                    >
                      <MoreHorizontal size={18} />
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}

        {visible.length > 0 && (
          <button type="button" className="bl-tlmore" onClick={() => void loadMore()} disabled={loadingMore || done}>
            {done ? '已经到底了' : loadingMore ? '加载中…' : '加载更多'}
          </button>
        )}
      </Section>
    </Page>
  )
}
