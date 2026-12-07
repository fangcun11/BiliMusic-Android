import { useCallback, useEffect, useRef, useState } from 'react'
import { Flame, Music, Play, RefreshCw, Sparkles } from 'lucide-react'
import { usePlayer } from '@/contexts/PlayerContext'
import { getMusicCenterRank, getMusicTimeline, getNewSongs, type MusicSong, type TimelineItem } from '@/services/api'
import { useTrackMenu } from '@/components/bili/TrackMenu'
import ListActions from '@/components/bili/ListActions'
import { Empty, Page, Section, Spinner, TrackRow } from '@/components/bili/ui'
import { formatAgo } from '@/utils/format'
import type { Track } from '@/types'

/** 时间线分区页签：key 是展示名，match 对应接口返回的 tname。 */
const TABS = [
  { key: '全部', match: null },
  { key: '翻唱', match: '翻唱' },
  { key: '音乐现场', match: '音乐现场' },
  { key: '原创', match: '原创音乐' },
  { key: 'MV', match: 'MV' },
] as const

type TabKey = (typeof TABS)[number]['key']

function timelineToTrack(item: TimelineItem): Track {
  return {
    id: item.bvid,
    title: item.title,
    artist: item.up,
    coverUrl: item.coverUrl,
    duration: item.duration,
    videoUrl: `https://www.bilibili.com/video/${item.bvid}`,
    bvid: item.bvid,
    cid: item.cid,
    playCount: item.view,
    isLiked: false,
  }
}

function songToTrack(s: MusicSong): Track {
  return {
    id: s.bvid,
    title: s.title,
    artist: s.artist,
    coverUrl: s.coverUrl,
    duration: 0,
    videoUrl: `https://www.bilibili.com/video/${s.bvid}`,
    bvid: s.bvid,
    aid: s.aid,
    cid: s.cid,
    playCount: 0,
    isLiked: false,
  }
}

export default function Recommend() {
  const [items, setItems] = useState<TimelineItem[]>([])
  const [tab, setTab] = useState<TabKey>('全部')
  const [blocked, setBlocked] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rankSongs, setRankSongs] = useState<MusicSong[]>([])
  const [newSongs, setNewSongs] = useState<MusicSong[]>([])
  const player = usePlayer()
  const { openMenu } = useTrackMenu()

  const seenRef = useRef<Set<string>>(new Set())
  const pageRef = useRef(0)
  const endRef = useRef(false)

  /** 连续拉页，直到凑够 want 条可用投稿或翻到底。分页接口不返回总数，只能靠空数组判断结束。 */
  const pull = useCallback(async (want: number): Promise<TimelineItem[]> => {
    const got: TimelineItem[] = []
    let tries = 0
    while (got.length < want && tries < 4 && !endRef.current) {
      const page = pageRef.current + 1
      const pageData = await getMusicTimeline(page, 20)
      pageRef.current = page
      setBlocked((n) => n + pageData.blocked)
      if (pageData.exhausted) {
        endRef.current = true
        break
      }
      for (const item of pageData.items) {
        const byBvid = item.bvid
        const byTitle = `t:${item.title.trim().toLowerCase()}`
        if (seenRef.current.has(byBvid) || seenRef.current.has(byTitle)) continue
        seenRef.current.add(byBvid)
        seenRef.current.add(byTitle)
        got.push(item)
      }
      tries += 1
    }
    if (endRef.current) setDone(true)
    return got
  }, [])

  const loadAll = useCallback(async () => {
    setLoading(true)
    setError(null)
    seenRef.current = new Set()
    pageRef.current = 0
    endRef.current = false
    setDone(false)
    setBlocked(0)
    setItems([])

    let ok = false
    try {
      const got = await pull(14)
      setItems(got)
      ok = ok || got.length > 0
    } catch {
      // 时间线失败不阻塞下面两个区块
    }
    try {
      setRankSongs(await getMusicCenterRank(30))
      ok = true
    } catch {
      // ignore
    }
    try {
      setNewSongs(await getNewSongs())
      ok = true
    } catch {
      // ignore
    }
    if (!ok) setError('加载失败')
    setLoading(false)
  }, [pull])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const loadMore = async () => {
    if (loadingMore || done) return
    setLoadingMore(true)
    try {
      const got = await pull(8)
      setItems((prev) => [...prev, ...got])
    } catch {
      // 静默失败，按钮还可以再点
    } finally {
      setLoadingMore(false)
    }
  }

  const handlePlay = (track: Track) => player.playNow(track)

  const visible = tab === '全部'
    ? items
    : items.filter((i) => i.tname === TABS.find((t) => t.key === tab)?.match)
  const hero = items[0]
  const ranks = rankSongs.slice(0, 10).map(songToTrack)
  const fresh = newSongs.slice(0, 6).map(songToTrack)

  if (loading) {
    return <Page><div style={{ padding: 56, display: 'grid', placeItems: 'center' }}><Spinner size={26} /></div></Page>
  }

  if (error) {
    return (
      <Page>
        <Empty
          icon={<RefreshCw size={22} />}
          title="加载失败"
          desc="推荐内容没能取到，检查网络后重试。"
          action={<button type="button" className="bl-btn bl-btn--pri" onClick={() => void loadAll()}>重新加载</button>}
        />
      </Page>
    )
  }

  return (
    <Page>
      {hero && (
        <button type="button" className="bl-hero" onClick={() => handlePlay(timelineToTrack(hero))}>
          <img src={hero.coverUrl} alt="" />
          <span className="bl-hero__mask" />
          <span className="bl-hero__tag">音乐区 · 最新投稿</span>
          <span className="bl-hero__txt">
            <b>{hero.title}</b>
            <span>{hero.up} · {hero.tname} · {formatAgo(hero.pubdate)}</span>
          </span>
          <span className="bl-hero__play"><Play size={17} fill="currentColor" /></span>
        </button>
      )}

      <div className="bl-fchips">
        {TABS.map((t) => {
          const count = t.key === '全部'
            ? items.length
            : items.filter((i) => i.tname === t.match).length
          return (
            <button
              key={t.key}
              type="button"
              className={`bl-fchip${tab === t.key ? ' is-on' : ''}`}
              onClick={() => setTab(t.key)}
            >
              <span>{t.key}</span><i>{count}</i>
            </button>
          )
        })}
      </div>

      <Section
        title={<><Music size={16} color="var(--bl-pink)" />音乐区新投稿</>}
        actions={<ListActions tracks={visible.map(timelineToTrack)} />}
      >
        {visible.length > 0 ? (
          <div className="bl-list">
            {visible.map((item) => {
              const track = timelineToTrack(item)
              return (
                <TrackRow
                  key={item.bvid}
                  track={track}
                  subtitle={<>{item.up} · {item.tname} · {formatAgo(item.pubdate)}</>}
                  current={player.currentTrack?.id === track.id}
                  playing={player.isPlaying}
                  onPlay={() => handlePlay(track)}
                  onMore={() => openMenu(track)}
                />
              )
            })}
          </div>
        ) : (
          <Empty
            icon={<Music size={20} />}
            title={tab === '全部' ? '暂时没有新投稿' : `${tab}区暂时没有新投稿`}
            desc={tab === '全部' ? '稍后刷新看看。' : '切到「全部」可以看到更多。'}
          />
        )}

        {visible.length > 0 && (
          <button type="button" className="bl-tlmore" onClick={() => void loadMore()} disabled={loadingMore || done}>
            {done ? '已经到底了' : loadingMore ? '加载中…' : '加载更多'}
          </button>
        )}

        {tab !== '全部' && visible.length > 0 && visible.length < 4 && (
          <div className="bl-tlmore__hint">该分区投稿不多，去「全部」逛逛？</div>
        )}

        {blocked > 0 && (
          <div className="bl-tlmore__hint">已屏蔽 {blocked} 条合集 / 切片 / reaction 等低质内容</div>
        )}
      </Section>

      <Section
        title={<><Flame size={16} color="var(--bl-pink)" />热歌榜</>}
        count={`${ranks.length} 首`}
        actions={<ListActions tracks={ranks} />}
      >
        <div className="bl-list">
          {ranks.map((track, index) => (
            <TrackRow
              key={track.id}
              track={track}
              index={index + 1}
              current={player.currentTrack?.id === track.id}
              playing={player.isPlaying}
              onPlay={() => handlePlay(track)}
              onMore={() => openMenu(track)}
            />
          ))}
        </div>
      </Section>

      <Section
        title={<><Sparkles size={16} color="var(--bl-pink)" />新歌速递</>}
        count={`${fresh.length} 首`}
        actions={<ListActions tracks={fresh} />}
      >
        <div className="bl-nscards">
          {fresh.map((track) => (
            <button
              key={track.id}
              type="button"
              className="bl-nscard"
              onClick={() => handlePlay(track)}
            >
              <span className="bl-nscard__cv">
                {track.coverUrl ? <img src={track.coverUrl} alt="" loading="lazy" /> : <Music size={18} />}
              </span>
              <b>{track.title}</b>
              <span>{track.artist}</span>
            </button>
          ))}
        </div>
      </Section>

      {!items.length && !ranks.length && !fresh.length && (
        <Empty icon={<Music size={22} />} title="暂时没有推荐" desc="稍后再来看看。" />
      )}
    </Page>
  )
}
